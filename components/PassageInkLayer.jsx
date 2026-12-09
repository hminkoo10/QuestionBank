"use client";

import {memo, useEffect, useLayoutEffect, useRef, useState} from "react";
import {strokeColorValue} from "./inkColors.js";
import {appendInkPoint, eraseAlong, eraseMarksAlong, inkBounds, inkBoxWidth, inkBudget, inkPath, inkPoint, inkWidths} from "./passageInk.js";
import {beginSplitInk, registerSplitInk, splitInkBusy} from "./splitInk.js";
import {fingerScrolls, glideInkPan, isTap, moveInkPan, noteStylus, startInkPan, stopInkGlide, stylusErases, tapThrough} from "./touchInk.js";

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
  const drawing = live?.strokes ?? (live?.stroke ? [live.stroke] : []);
  const shown = drawing.length ? [...strokes, ...drawing] : strokes;
  return <>
    {shown.filter(stroke => stroke.tool === "highlight").map(stroke => <Stroke key={stroke.id} stroke={stroke} />)}
    {shown.filter(stroke => stroke.tool === "pen").map(stroke => <Stroke key={stroke.id} stroke={stroke} />)}
  </>;
}

// The layer's x = 0 sits `--qb-ink-start` in from its left edge: the width of the margin it takes
// left of the text box (0 unless the surface sets it).
const inkOrigin = size => ({transform: `translateX(var(--qb-ink-start, 0px)) scale(${size})`});

// `start`: room for ink written left of the text box, in px; `displayWidth` the width to its right.
export function PassageInkDisplay({strokes, size, displayWidth, start = 0}) {
  const style = start ? {left: -start, width: displayWidth ? displayWidth + start : `calc(100% + ${start}px)`, '--qb-ink-start': start + 'px'}
    : displayWidth ? {width: displayWidth} : undefined;
  return <svg className="qb-reading-ink" aria-hidden="true" data-tool="select" style={style}>
    <g style={inkOrigin(size)}><InkPaths strokes={strokes} /></g>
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
  const svg = useRef(null);
  const splitHandle = useRef(null);
  splitHandle.current = {strokes, marks, markBoxes, size, setLive, onChange, onErase, onMarks, onFull};
  // Fingers on the layer (pointer id → position), and the last midpoint while they scroll.
  const touches = useRef(new Map());
  const pan = useRef(null);

  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);
  useLayoutEffect(() => registerSplitInk(svg.current, splitHandle), []);
  useEffect(() => {
    touches.current.clear();
    pan.current = null;
    return () => stopInkGlide(pan);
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
    const gesture = pan.current;
    const tapped = up && gesture?.fingers === 1 && touches.current.size === 1 && touches.current.has(event.pointerId) && isTap(gesture.start, event);
    if (!touches.current.delete(event.pointerId) || !gesture) return;
    if (tapped) tapThrough(event.currentTarget, event.clientX, event.clientY);
    if (!up || !touches.current.size) {
      pan.current = null;
      if (up && !tapped) glideInkPan(pan, gesture);
    } else {
      Object.assign(gesture, middle());
    }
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
      if (state.bridge) {
        state.bridge.paint();
        return;
      }
      setLive(state.tool === "erase" ? {remaining: state.remaining} : {stroke: {...state.stroke, points: [...state.stroke.points]}});
      if (state.tool === "erase" && state.marks !== state.shownMarks) {
        state.shownMarks = state.marks;
        onMarks?.(state.marks);
      }
    });
  }

  function begin(event) {
    noteStylus(event);
    if (splitInkBusy(event.currentTarget)) {
      event.preventDefault();
      return;
    }
    if (event.pointerType === "touch" && tool !== "select") {
      touches.current.set(event.pointerId, {x: event.clientX, y: event.clientY});
      // While a stylus writes, a resting palm does nothing; once one has written, a finger scrolls.
      if (active.current && !active.current.touch) {
        event.preventDefault();
        return;
      }
      if (fingerScrolls(event)) {
        pan.current = startInkPan(event, middle(), 1, {chainVertical: true});
        return;
      }
      if (touches.current.size >= 2) {
        // A second finger turns the gesture into a scroll and drops the stroke a finger started.
        if (active.current?.touch) {
          active.current.bridge?.finish(false);
          active.current = null;
          window.cancelAnimationFrame(frame.current);
          frame.current = 0;
          setLive(null);
        }
        pan.current = startInkPan(event, middle(), 2, {chainVertical: true});
        return;
      }
    }
    const barrelEraser = stylusErases(event);
    if (active.current || tool === "select" || !event.isPrimary || (event.button !== 0 && !barrelEraser)) return;
    const bounds = inkBounds(event.currentTarget);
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
    const gesture = {pointer: event.pointerId, touch: event.pointerType === "touch", tool: chosen,
      start: {x: event.clientX, y: event.clientY, at: performance.now(), travel: 0},
    };
    const bridge = beginSplitInk(event.currentTarget, chosen, strokeColor, strokeId);
    if (bridge) {
      active.current = {...gesture, bridge};
      bridge.sample([event]);
      preview(active.current);
      return;
    }
    const state = {
      ...gesture, remaining: strokes, budget,
      marks: chosen === "erase" ? marks : [], shownMarks: marks,
      // Where each mark's text lies, measured once: the layout holds still while erasing.
      boxes: new Map(chosen === "erase" && marks.length ? (markBoxes?.(bounds) ?? []).map((rects, index) => [marks[index], rects]) : []),
      stroke: chosen === "erase" ? null : {
        id: strokeId(), tool: chosen, w: inkBoxWidth(event.currentTarget.parentElement.getBoundingClientRect().width, size), points: [], ...strokeColor && {color: strokeColor},
      },
    };
    active.current = state;
    sample(state, inkPoint(event, bounds, size));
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
    state.start.travel = Math.max(state.start.travel, Math.hypot(event.clientX - state.start.x, event.clientY - state.start.y));
    const samples = event.nativeEvent.getCoalescedEvents?.();
    if (state.bridge) {
      state.bridge.sample(samples?.length ? samples : [event]);
      preview(state);
      return;
    }
    const bounds = inkBounds(event.currentTarget);
    if (!bounds.width || !bounds.height) return;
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
    if (state.bridge) {
      const retained = keep && !(isTap(state.start, event) && tapThrough(event.currentTarget, event.clientX, event.clientY));
      if (retained) state.bridge.sample([event]);
      state.bridge.finish(retained);
      return;
    }
    if (state.tool === "erase" && state.shownMarks !== marks) onMarks?.(null);
    if (!keep) return;
    // A tap on an answer or a button presses it instead of leaving a dot.
    if (isTap(state.start, event) && tapThrough(event.currentTarget, event.clientX, event.clientY)) return;
    const bounds = inkBounds(event.currentTarget);
    if (bounds.width && bounds.height) sample(state, inkPoint(event, bounds, size));
    if (state.tool !== "erase") onChange([...strokes, state.stroke]);
    else if (state.remaining !== strokes || state.marks !== marks) {
      if (onErase) onErase(state.remaining, state.marks);
      else onChange(state.remaining);
    }
  }

  const shown = live?.remaining ?? strokes;
  return <svg
    ref={svg}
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
    <g style={inkOrigin(size)}>
      {/* Highlighter under pen, so pen lines keep their colour where the two cross. */}
      <InkPaths strokes={shown} live={live} />
    </g>
  </svg>;
}
