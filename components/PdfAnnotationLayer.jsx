"use client";

import {memo, useEffect, useImperativeHandle, useRef, useState} from "react";
import {strokeColorValue} from "./inkColors.js";
import {appendNotePoint, intersectsNote, notePath, noteTools, pointerPoint, readPageNotes, viewWidth, writePageNotes} from "./pdfAnnotations";
import {fingerScrolls, glideInkPan, moveInkPan, noteStylus, startInkPan, stopInkGlide} from "./touchInk.js";

const undoLimit = 35;

const Note = memo(function Note({stroke, height}) {
  return <path
    data-note-type={stroke.tool}
    d={notePath(stroke.points, height)}
    fill="none"
    stroke={strokeColorValue(stroke)}
    strokeWidth={noteTools[stroke.tool]}
    strokeLinecap="round"
    strokeLinejoin="round"
  />;
});

export function PdfAnnotationDisplay({aspect, strokes}) {
  if (!strokes.length) return null;
  const height = viewWidth * aspect;
  return <svg className="qb-exam-pdf-notes" aria-hidden="true" data-tool="pan" viewBox={`0 0 ${viewWidth} ${height}`} preserveAspectRatio="none">
    {strokes.map(stroke => <Note key={stroke.id} stroke={stroke} height={height} />)}
  </svg>;
}

// A new pen stroke takes the pen colour `color`, a highlighter stroke `highlightColor`. Two fingers
// scroll the PDF while a tool is on; once a stylus has written, one finger scrolls too (see touchInk.js).
export default function PdfAnnotationLayer({noteKey, history, aspect, tool, color, highlightColor, loading, undoRef, onUndo, onStored}) {
  const [{strokes, past, future}, setSheet] = useState(() => {
    const saved = history.current.get(noteKey);
    if (saved) return saved;
    try { return {strokes: readPageNotes(window.localStorage, noteKey), past: [], future: []}; }
    catch { return {strokes: [], past: [], future: []}; }
  });
  const [live, setLive] = useState(null);
  const active = useRef(null);
  const redraw = useRef(0);
  // Fingers on the page (pointer id → position) and the scroll they are making.
  const touches = useRef(new Map());
  const pan = useRef(null);
  const height = viewWidth * aspect;

  function middle() {
    let x = 0;
    let y = 0;
    for (const point of touches.current.values()) {
      x += point.x;
      y += point.y;
    }
    return {x: x / touches.current.size, y: y / touches.current.size};
  }

  function release(event, up = false) {
    const gesture = pan.current;
    if (!touches.current.delete(event.pointerId) || !gesture) return;
    if (!up || !touches.current.size) {
      pan.current = null;
      if (up) glideInkPan(pan, gesture);
    } else {
      Object.assign(gesture, middle());
    }
  }

  function persist(next, previous, later = []) {
    const updated = {strokes: next, past: previous, future: later};
    setSheet(updated);
    history.current.set(noteKey, updated);
    let stored;
    try { stored = writePageNotes(window.localStorage, noteKey, next); }
    catch { stored = false; }
    onStored({key: noteKey, stored});
  }

  useImperativeHandle(undoRef, () => ({
    undo() {
      if (active.current || !past.length) return false;
      persist(past[past.length - 1], past.slice(0, -1), [...future, strokes]);
      return true;
    },
    redo() {
      if (active.current || !future.length) return false;
      persist(future[future.length - 1], [...past.slice(-(undoLimit - 1)), strokes], future.slice(0, -1));
      return true;
    },
  }));

  useEffect(() => onUndo({key: noteKey, enabled: past.length > 0, redo: future.length > 0}), [noteKey, onUndo, past.length, future.length]);
  useEffect(() => () => window.cancelAnimationFrame(redraw.current), []);
  useEffect(() => {
    touches.current.clear();
    pan.current = null;
    return () => stopInkGlide(pan);
  }, [tool, loading]);

  function drawSample(state, point) {
    if (state.tool === "erase") {
      const last = state.last ?? point;
      const distance = Math.hypot(point[0] - last[0], (point[1] - last[1]) * aspect);
      const segments = Math.min(200, Math.max(1, Math.ceil(distance / 25)));
      for (let step = 1; step <= segments; step++) {
        const ratio = step / segments;
        const sample = [last[0] + (point[0] - last[0]) * ratio, last[1] + (point[1] - last[1]) * ratio];
        state.remaining = state.remaining.filter(stroke => !intersectsNote(stroke, sample, height));
      }
      state.last = point;
    } else {
      appendNotePoint(state.stroke.points, point);
    }
  }

  function preview(state) {
    if (redraw.current) return;
    redraw.current = window.requestAnimationFrame(() => {
      redraw.current = 0;
      if (active.current !== state) return;
      setLive(state.tool === "erase" ? {remaining: state.remaining} : {stroke: {...state.stroke, points: [...state.stroke.points]}});
    });
  }

  function begin(event) {
    noteStylus(event);
    if (event.pointerType === "touch" && !loading && tool !== "pan") {
      touches.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
      // While a stylus writes, a resting palm does nothing.
      if (active.current && !active.current.touch) {
        event.preventDefault();
        return;
      }
      if (fingerScrolls(event)) {
        pan.current = startInkPan(event, middle(), 1);
        return;
      }
      if (touches.current.size >= 2) {
        if (active.current?.touch) {
          active.current = null;
          window.cancelAnimationFrame(redraw.current);
          redraw.current = 0;
          setLive(null);
        }
        pan.current = startInkPan(event, middle(), 2);
        return;
      }
    }
    const barrelEraser = event.pointerType === "pen" && (event.button === 5 || event.buttons === 32);
    if (active.current || loading || tool === "pan" || (event.button !== 0 && !barrelEraser)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    event.preventDefault();
    const selected = barrelEraser ? "erase" : tool;
    const state = {
      pointer: event.pointerId, touch: event.pointerType === "touch", tool: selected, remaining: strokes,
      stroke: selected === "erase" ? null : {id: crypto.randomUUID(), tool: selected, points: [],
        ...selected === "pen" && color && {color}, ...selected === "highlight" && highlightColor && {color: highlightColor}},
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    active.current = state;
    drawSample(state, pointerPoint(event, bounds));
    preview(state);
  }

  function move(event) {
    if (pan.current && touches.current.has(event.pointerId)) {
      touches.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
      if (touches.current.size >= pan.current.fingers) moveInkPan(pan.current, middle(), event);
      return;
    }
    const state = active.current;
    if (!state || state.pointer !== event.pointerId) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const samples = event.nativeEvent.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) drawSample(state, pointerPoint(sample, bounds));
    preview(state);
  }

  function stop(event, retain) {
    const state = active.current;
    if (!state || state.pointer !== event.pointerId) return;
    if (retain) {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (bounds.width && bounds.height) drawSample(state, pointerPoint(event, bounds));
      const next = state.tool === "erase" ? state.remaining : [...strokes, state.stroke];
      if (state.tool !== "erase" || next.length !== strokes.length) {
        persist(next, [...past.slice(-(undoLimit - 1)), strokes]);
      }
    }
    active.current = null;
    window.cancelAnimationFrame(redraw.current);
    redraw.current = 0;
    setLive(null);
  }

  return <svg
    className="qb-exam-pdf-notes"
    aria-hidden="true"
    data-tool={loading ? "pan" : tool}
    viewBox={"0 0 " + viewWidth + " " + height}
    preserveAspectRatio="none"
    onPointerDown={begin}
    onPointerMove={move}
    onPointerUp={event => {
      release(event, true);
      stop(event, true);
    }}
    onPointerCancel={event => {
      release(event);
      stop(event, false);
    }}
    onLostPointerCapture={event => {
      release(event);
      stop(event, false);
    }}
  >
    {(live?.remaining ?? strokes).map(stroke => <Note key={stroke.id} stroke={stroke} height={height} />)}
    {live?.stroke && <Note stroke={live.stroke} height={height} />}
  </svg>;
}
