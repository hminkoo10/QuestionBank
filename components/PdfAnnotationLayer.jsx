"use client";

import {memo, useEffect, useImperativeHandle, useRef, useState} from "react";
import {penColorValue} from "./inkColors.js";
import {appendNotePoint, intersectsNote, notePath, noteTools, pointerPoint, readPageNotes, viewWidth, writePageNotes} from "./pdfAnnotations";

const undoLimit = 35;

const Note = memo(function Note({stroke, height}) {
  return <path
    data-note-type={stroke.tool}
    d={notePath(stroke.points, height)}
    fill="none"
    stroke={stroke.tool === "pen" ? penColorValue(stroke.color) : undefined}
    strokeWidth={noteTools[stroke.tool]}
    strokeLinecap="round"
    strokeLinejoin="round"
  />;
});

// A new pen stroke takes the pen colour `color`.
export default function PdfAnnotationLayer({noteKey, history, aspect, tool, color, loading, undoRef, onUndo, onStored}) {
  const [{strokes, past, future}, setSheet] = useState(() => {
    const saved = history.current.get(noteKey);
    if (saved) return saved;
    try { return {strokes: readPageNotes(window.localStorage, noteKey), past: [], future: []}; }
    catch { return {strokes: [], past: [], future: []}; }
  });
  const [live, setLive] = useState(null);
  const active = useRef(null);
  const redraw = useRef(0);
  const height = viewWidth * aspect;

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
    const barrelEraser = event.pointerType === "pen" && (event.button === 5 || event.buttons === 32);
    if (active.current || loading || tool === "pan" || (event.button !== 0 && !barrelEraser)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    event.preventDefault();
    const selected = barrelEraser ? "erase" : tool;
    const state = {
      pointer: event.pointerId, tool: selected, remaining: strokes,
      stroke: selected === "erase" ? null : {id: crypto.randomUUID(), tool: selected, points: [], ...selected === "pen" && color && {color}},
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    active.current = state;
    drawSample(state, pointerPoint(event, bounds));
    preview(state);
  }

  function move(event) {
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
    onPointerUp={event => stop(event, true)}
    onPointerCancel={event => stop(event, false)}
    onLostPointerCapture={event => stop(event, false)}
  >
    {(live?.remaining ?? strokes).map(stroke => <Note key={stroke.id} stroke={stroke} height={height} />)}
    {live?.stroke && <Note stroke={live.stroke} height={height} />}
  </svg>;
}
