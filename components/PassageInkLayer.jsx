"use client";

import {memo, useEffect, useRef, useState} from "react";
import {INK_UNIT, appendInkPoint, eraseAlong, inkBudget, inkPath, inkPoint, inkWidths} from "./passageInk.js";

const strokeId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);

const Stroke = memo(function Stroke({stroke}) {
  return <path
    data-ink={stroke.tool}
    d={inkPath(stroke.points)}
    fill="none"
    strokeWidth={inkWidths[stroke.tool]}
    strokeLinecap="round"
    strokeLinejoin="round"
  />;
});

// Freehand ink over a passage's text box. Pointer Events cover mouse, touch and stylus; a
// stylus's barrel button erases. While the tool is "select" the layer lets clicks through so
// text can be selected and scrolled.
export default function PassageInkLayer({strokes, size, tool, onChange, onFull}) {
  const [live, setLive] = useState(null);
  const active = useRef(null);
  const frame = useRef(0);

  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);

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
      pointer: event.pointerId, tool: chosen, remaining: strokes, budget,
      stroke: chosen === "erase" ? null : {id: strokeId(), tool: chosen, w: Math.round(bounds.width / size * INK_UNIT), points: []},
    };
    active.current = state;
    sample(state, inkPoint(event, bounds, size));
    preview(state);
  }

  function move(event) {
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
    onPointerUp={event => stop(event, true)}
    onPointerCancel={event => stop(event, false)}
    onLostPointerCapture={event => stop(event, false)}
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
