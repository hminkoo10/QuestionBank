"use client";

import {memo, useEffect, useRef, useState} from "react";
import {strokeColorValue} from "./inkColors.js";
import {INK_UNIT, appendInkPoint, eraseAlong, eraseMarksAlong, inkBudget, inkPath, inkPoint, inkWidths} from "./passageInk.js";
import {fingerScrolls, isTap, noteStylus, scrollBox, scrollBoxBy, stylusErases, tapThrough} from "./touchInk.js";

const strokeId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

const Stroke = memo(function Stroke({stroke}) {
  return <path
    data-ink={stroke.tool}
    d={inkPath(stroke.points)}
    fill="none"
    stroke={strokeColorValue(stroke)}
    strokeWidth={inkWidths[stroke.tool]}
    strokeLinecap="round"
    strokeLinejoin="round"
  />;
});

function InkPaths({strokes, live}) {
  return <>
    {strokes.filter(stroke => stroke.tool === "highlight").map(stroke => <Stroke key={stroke.id} stroke={stroke} />)}
    {live?.stroke?.tool === "highlight" && <Stroke stroke={live.stroke} />}
    {strokes.filter(stroke => stroke.tool === "pen").map(stroke => <Stroke key={stroke.id} stroke={stroke} />)}
    {live?.stroke?.tool === "pen" && <Stroke stroke={live.stroke} />}
  </>;
}

export function PassageInkDisplay({strokes, size}) {
  return <svg className="qb-reading-ink" aria-hidden="true" data-tool="select">
    <g transform={`scale(${size})`}><InkPaths strokes={strokes} /></g>
  </svg>;
}

// Freehand ink over a note surface. Pointer Events cover mouse, touch and stylus; a stylus's
// barrel button erases. While the tool is "select" the layer lets clicks through so text can be
// selected, answers picked and the page scrolled. While drawing, two fingers scroll the page,
// since one finger draws; once a stylus has written, one finger scrolls too (see touchInk.js).
// A tap (not a stroke) with any tool, or with a scrolling finger, presses the answer or button under
// it, so a student writing with a pencil picks ③ without switching tools.
// A new pen stroke takes the pen colour `color`, a new highlighter stroke `highlightColor`.
// The eraser also takes away text marks (선택한 글 표시) it passes over: `marks` are the marks
// and `markBoxes(bounds)` the rectangles of their text in ink units; `onMarks` shows the marks
// left while erasing (null when done), and `onErase` keeps what is left of both.
export default function PassageInkLayer({strokes, marks = [], markBoxes, size, tool, color, highlightColor, onChange, onErase, onMarks, onFull}) {
  const [live, setLive] = useState(null);
  const active = useRef(null);
  const frame = useRef(0);
  // Fingers on the layer (pointer id → position), and the last midpoint while they scroll.
  const touches = useRef(new Map());
  const pan = useRef(null);

  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    touches.current.clear();
    pan.current = null;
  }, [tool]);

  function middle() {
    let x = 0;
    let y = 0;
    for (const point of touches.current.values()) {
      x += point.x;
      y += point.y;
    }
    return {x: x / touches.current.size, y: y / touches.current.size};
  }

  // `up`: the finger lifted (not cancelled). A one-finger scroll that never moved was a tap.
  function release(event, up = false) {
    const tapped = up && pan.current?.fingers === 1 && touches.current.size === 1 && touches.current.has(event.pointerId) && isTap(pan.current.start, event);
    if (touches.current.delete(event.pointerId) && touches.current.size < (pan.current?.fingers ?? 2)) pan.current = null;
    if (tapped) tapThrough(event.currentTarget, event.clientX, event.clientY);
  }

  function startPan(event, fingers) {
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The scroll still follows the other finger.
    }
    pan.current = {...middle(), fingers, box: scrollBox(event.currentTarget), start: {x: event.clientX, y: event.clientY, at: performance.now(), travel: 0}};
  }

  function sample(state, point) {
    if (state.tool === "erase") {
      state.remaining = eraseAlong(state.remaining, state.last ?? point, point);
      if (state.marks.length) state.marks = eraseMarksAlong(state.marks, state.marks.map(mark => state.boxes.get(mark) ?? []), state.last ?? point, point);
      state.last = point;
    } else if (!state.full && !appendInkPoint(state.stroke.points, point, state.budget)) {
      state.full = true;
    }
  }

  function preview(state) {
    if (frame.current) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = 0;
      if (active.current !== state) return;
      setLive(state.tool === "erase" ? {remaining: state.remaining} : {stroke: {...state.stroke, points: [...state.stroke.points]}});
      if (state.tool === "erase" && state.marks !== state.shownMarks) {
        state.shownMarks = state.marks;
        onMarks?.(state.marks);
      }
    });
  }

  function begin(event) {
    noteStylus(event);
    if (event.pointerType === "touch" && tool !== "select") {
      touches.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
      // While a stylus writes, a resting palm does nothing; once one has written, a finger scrolls.
      if (active.current && !active.current.touch) {
        event.preventDefault();
        return;
      }
      if (fingerScrolls(event)) {
        startPan(event, 1);
        return;
      }
      if (touches.current.size >= 2) {
        // A second finger turns the gesture into a scroll and drops the stroke a finger started.
        if (active.current?.touch) {
          active.current = null;
          window.cancelAnimationFrame(frame.current);
          frame.current = 0;
          setLive(null);
        }
        startPan(event, 2);
        return;
      }
    }
    const barrelEraser = stylusErases(event);
    if (active.current || tool === "select" || !event.isPrimary || (event.button !== 0 && !barrelEraser)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    event.preventDefault();
    const chosen = barrelEraser ? "erase" : tool;
    const budget = chosen === "erase" ? 0 : inkBudget(strokes);
    if (chosen !== "erase" && !budget) {
      onFull();
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser no longer tracks still draws; it just is not captured.
    }
    const strokeColor = chosen === "pen" ? color : chosen === "highlight" ? highlightColor : null;
    const state = {
      pointer: event.pointerId, touch: event.pointerType === "touch", tool: chosen, remaining: strokes, budget,
      start: {x: event.clientX, y: event.clientY, at: performance.now(), travel: 0},
      marks: chosen === "erase" ? marks : [], shownMarks: marks,
      // Where each mark's text lies, measured once: the layout holds still while erasing.
      boxes: new Map(chosen === "erase" && marks.length ? (markBoxes?.(bounds) ?? []).map((rects, index) => [marks[index], rects]) : []),
      stroke: chosen === "erase" ? null : {
        id: strokeId(), tool: chosen, w: Math.round(bounds.width / size * INK_UNIT), points: [], ...strokeColor && {color: strokeColor},
      },
    };
    active.current = state;
    sample(state, inkPoint(event, bounds, size));
    preview(state);
  }

  function move(event) {
    if (pan.current && touches.current.has(event.pointerId)) {
      event.preventDefault();
      touches.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
      const point = middle();
      const {start} = pan.current;
      start.travel = Math.max(start.travel, Math.hypot(event.clientX - start.x, event.clientY - start.y));
      scrollBoxBy(pan.current.box, pan.current.x - point.x, pan.current.y - point.y, {chainVertical: true});
      Object.assign(pan.current, point);
      return;
    }
    const state = active.current;
    if (!state || state.pointer !== event.pointerId) return;
    event.preventDefault();
    state.start.travel = Math.max(state.start.travel, Math.hypot(event.clientX - state.start.x, event.clientY - state.start.y));
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const samples = event.nativeEvent.getCoalescedEvents?.();
    for (const item of samples?.length ? samples : [event]) sample(state, inkPoint(item, bounds, size));
    preview(state);
  }

  function stop(event, keep) {
    const state = active.current;
    if (!state || state.pointer !== event.pointerId) return;
    active.current = null;
    window.cancelAnimationFrame(frame.current);
    frame.current = 0;
    setLive(null);
    if (state.tool === "erase" && state.shownMarks !== marks) onMarks?.(null);
    if (!keep) return;
    // A tap on an answer or a button presses it instead of leaving a dot.
    if (isTap(state.start, event) && tapThrough(event.currentTarget, event.clientX, event.clientY)) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width && bounds.height) sample(state, inkPoint(event, bounds, size));
    if (state.tool !== "erase") onChange([...strokes, state.stroke]);
    else if (state.remaining !== strokes || state.marks !== marks) {
      if (onErase) onErase(state.remaining, state.marks);
      else onChange(state.remaining);
    }
  }

  const shown = live?.remaining ?? strokes;
  return <svg
    className="qb-reading-ink"
    aria-hidden="true"
    data-tool={tool}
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
    <g transform={`scale(${size})`}>
      {/* Highlighter under pen, so pen lines keep their colour where the two cross. */}
      <InkPaths strokes={shown} live={live} />
    </g>
  </svg>;
}
