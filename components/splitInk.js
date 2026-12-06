import {appendInkPoint, eraseAlong, eraseMarksAlong, inkBoxWidth, inkLimits, inkPoint, inkPointCount} from "./passageInk.js";

const layers = new WeakMap();
const gestures = new WeakMap();
const inkSelectors = [
  ":scope > .qb-reading-passage > .qb-reading-content > svg.qb-reading-ink",
  ":scope > .qb-exam-split-question > .qb-exam-question-ink > svg.qb-reading-ink",
];

export function registerSplitInk(node, handle) {
  const split = node.closest(".qb-exam-split");
  layers.set(node, handle);
  return () => {
    gestures.get(split)?.finish(false);
    layers.delete(node);
  };
}

export function splitInkBusy(node) {
  const active = gestures.get(node.closest(".qb-exam-split"));
  return active && active.origin !== node;
}

// A pointer can travel past the boundary between samples, so cut the actual line at the edge.
export function clipInkLine(from, to, bounds) {
  if (bounds.left > bounds.right || bounds.top > bounds.bottom) return null;
  let enter = 0;
  let leave = 1;
  for (const [axis, min, max] of [["clientX", bounds.left, bounds.right], ["clientY", bounds.top, bounds.bottom]]) {
    const start = from[axis];
    const travel = to[axis] - start;
    if (!travel) {
      if (start < min || start > max) return null;
      continue;
    }
    const a = (min - start) / travel;
    const b = (max - start) / travel;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return null;
  }
  const pointAt = t => ({clientX: from.clientX + (to.clientX - from.clientX) * t, clientY: from.clientY + (to.clientY - from.clientY) * t});
  return {start: pointAt(enter), end: pointAt(leave), keepsGoing: leave === 1};
}

function surfaceBounds(part) {
  const bounds = part.node.getBoundingClientRect();
  const clip = part.pane?.getBoundingClientRect() ?? bounds;
  return {
    bounds,
    visible: {left: Math.max(bounds.left, clip.left, 0), right: Math.min(bounds.right, clip.right, window.innerWidth),
      top: Math.max(bounds.top, clip.top, 0), bottom: Math.min(bounds.bottom, clip.bottom, window.innerHeight)},
  };
}

function placeSegment(part, points, tool, color, nextId) {
  if (!part.current) {
    if (!part.pointBudget || part.initial.strokes.length + part.strokes.length >= inkLimits.strokes) {
      if (!part.warned) part.handle.current.onFull();
      part.warned = true;
      return;
    }
    part.current = {id: nextId(), tool, w: part.width, points: [], ...color && {color}};
    part.strokes.push(part.current);
  }
  const samples = part.current.points;
  const count = samples.length / 2;
  const budget = Math.min(inkLimits.points, count + part.pointBudget);
  for (const point of points) appendInkPoint(samples, point, budget);
  part.pointBudget -= samples.length / 2 - count;
}

// The SVG that started the gesture keeps pointer capture and all of the usual tap/scroll rules.
// Each side keeps its own paper coordinates and storage key, including after changing questions.
export function beginSplitInk(origin, tool, color, nextId) {
  const split = origin.closest(".qb-exam-split");
  if (!split || !window.matchMedia("(min-width: 900px)").matches) return null;
  const nodes = inkSelectors.map(selector => split.querySelector(selector));
  if (!nodes.includes(origin) || !nodes.every(node => layers.has(node))) return null;
  const group = Symbol();
  const parts = nodes.map((node, index) => {
    const handle = layers.get(node);
    const initial = handle.current;
    return {node, handle, initial, pane: index === 0 ? node.closest(".qb-reading-passage") : null,
      width: inkBoxWidth(node.parentElement.getBoundingClientRect().width, initial.size),
      strokes: [], current: null, pointBudget: inkLimits.total - inkPointCount(initial.strokes),
      remaining: initial.strokes, marks: initial.marks, shownMarks: initial.marks, boxes: null};
  });
  let last = null;
  let done = false;

  function sample(events) {
    if (done) return;
    const geometry = parts.map(surfaceBounds);
    for (const event of events) {
      const point = {clientX: event.clientX, clientY: event.clientY};
      parts.forEach((part, index) => {
        const {bounds, visible} = geometry[index];
        const segment = clipInkLine(last ?? point, point, visible);
        if (segment) {
          const from = inkPoint(segment.start, bounds, part.initial.size);
          const to = inkPoint(segment.end, bounds, part.initial.size);
          if (tool === "erase") {
            part.remaining = eraseAlong(part.remaining, from, to);
            if (part.marks.length) {
              part.boxes ??= new Map(part.initial.markBoxes(bounds).map((rects, offset) => [part.initial.marks[offset], rects]));
              part.marks = eraseMarksAlong(part.marks, part.marks.map(mark => part.boxes.get(mark) ?? []), from, to);
            }
          } else placeSegment(part, [from, to], tool, color, nextId);
        }
        if (!segment?.keepsGoing) part.current = null;
      });
      last = point;
    }
  }

  function paint() {
    if (done) return;
    for (const part of parts) {
      const active = part.handle.current;
      if (part.strokes.length) active.setLive({strokes: part.strokes.map(stroke => ({...stroke, points: [...stroke.points]}))});
      else if (part.remaining !== part.initial.strokes) active.setLive({remaining: part.remaining});
      if (part.marks !== part.shownMarks) {
        part.shownMarks = part.marks;
        active.onMarks(part.marks);
      }
    }
  }

  function finish(keep) {
    if (done) return;
    done = true;
    gestures.delete(split);
    for (const part of parts) {
      if (!part.node.isConnected) continue;
      const active = part.handle.current;
      active.setLive(null);
      if (part.shownMarks !== part.initial.marks) active.onMarks(null);
      if (!keep) continue;
      if (part.strokes.length) active.onChange([...active.strokes, ...part.strokes], group);
      else if (part.remaining !== part.initial.strokes || part.marks !== part.initial.marks) active.onErase(part.remaining, part.marks, group);
    }
  }

  const gesture = {origin, sample, paint, finish};
  gestures.set(split, gesture);
  return gesture;
}
