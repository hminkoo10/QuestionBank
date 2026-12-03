"use client";

import {memo, useEffect, useRef, useState} from "react";
import {penColorValue} from "./inkColors.js";
import {INK_UNIT, appendInkPoint, eraseAlong, inkBudget, inkPath, inkPoint, inkWidths} from "./passageInk.js";

const strokeId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

const Stroke = memo(function Stroke({stroke}) {
  return <path
    data-ink={stroke.tool}
    d={inkPath(stroke.points)}
    fill="none"
    stroke={stroke.tool === "pen" ? penColorValue(stroke.color) : undefined}
    strokeWidth={inkWidths[stroke.tool]}
    strokeLinecap="round"
    strokeLinejoin="round"
  />;
});

// Freehand ink over a note surface. Pointer Events cover mouse, touch and stylus; a stylus's
// barrel button erases. While the tool is "select" the layer lets clicks through so text can be
// selected, answers picked and the page scrolled. While drawing, two fingers scroll the page,
// since one finger draws. A new pen stroke takes the pen colour `color`.
export default function PassageInkLayer({strokes, size, tool, color, onChange, onFull}) {
  const [live, setLive] = useState(null);
  const active = useRef(null);
  const frame = useRef(0);
  // Fingers on the layer (pointer id → clientY), and the last midpoint while two of them scroll.
  const touches = useRef(new Map());
  const pan = useRef(null);

  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    touches.current.clear();
    pan.current = null;
  }, [tool]);

  function middle() {
    let total = 0;
    for (const y of touches.current.values()) total += y;
    return total / touches.current.size;
  }

  function release(event) {
    if (touches.current.delete(event.pointerId) && touches.current.size < 2) pan.current = null;
  }

  function sample(state, point) {
    if (state.tool === "erase") {
      state.remaining = eraseAlong(state.remaining, state.last ?? point, point);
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
    });
  }

  function begin(event) {
    if (event.pointerType === "touch" && tool !== "select") {
      touches.current.set(event.pointerId, event.clientY);
      if (touches.current.size >= 2) {
        // A second finger turns the gesture into a scroll and drops the stroke a finger started.
        event.preventDefault();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // The scroll still follows the other finger.
        }
        if (active.current?.touch) {
          active.current = null;
          window.cancelAnimationFrame(frame.current);
          frame.current = 0;
          setLive(null);
        }
        pan.current = {y: middle()};
        return;
      }
    }
    const barrelEraser = event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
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
    const state = {
      pointer: event.pointerId, touch: event.pointerType === "touch", tool: chosen, remaining: strokes, budget,
      stroke: chosen === "erase" ? null : {
        id: strokeId(), tool: chosen, w: Math.round(bounds.width / size * INK_UNIT), points: [], ...chosen === "pen" && color && {color},
      },
    };
    active.current = state;
    sample(state, inkPoint(event, bounds, size));
    preview(state);
  }

  function move(event) {
    if (pan.current && touches.current.has(event.pointerId)) {
      event.preventDefault();
      touches.current.set(event.pointerId, event.clientY);
      const y = middle();
      window.scrollBy(0, pan.current.y - y);
      pan.current.y = y;
      return;
    }
    const state = active.current;
    if (!state || state.pointer !== event.pointerId) return;
    event.preventDefault();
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
    if (!keep) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width && bounds.height) sample(state, inkPoint(event, bounds, size));
    if (state.tool !== "erase") onChange([...strokes, state.stroke]);
    else if (state.remaining !== strokes) onChange(state.remaining);
  }

  const shown = live?.remaining ?? strokes;
  return <svg
    className="qb-reading-ink"
    aria-hidden="true"
    data-tool={tool}
    onPointerDown={begin}
    onPointerMove={move}
    onPointerUp={event => {
      release(event);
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
      {shown.filter(stroke => stroke.tool === "highlight").map(stroke => <Stroke key={stroke.id} stroke={stroke} />)}
      {live?.stroke?.tool === "highlight" && <Stroke stroke={live.stroke} />}
      {shown.filter(stroke => stroke.tool === "pen").map(stroke => <Stroke key={stroke.id} stroke={stroke} />)}
      {live?.stroke?.tool === "pen" && <Stroke stroke={live.stroke} />}
    </g>
  </svg>;
}
