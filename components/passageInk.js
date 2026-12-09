// Pen and highlighter strokes on a reading passage, plus the controller that the passages on
// the attempt screen share for the current tool and undo/redo.
//
// Coordinates are hundredths of an em measured from the top-left of the passage's text box.
// The text box is sized in em too, so a stroke stays on its words when the text size changes.
// On the attempt paper a question's layer reaches into the blank margins on both sides, so x
// may be negative there (left of the text box) or past its width (right of it).

import {DEFAULT_HIGHLIGHT_COLOR, DEFAULT_PEN_COLOR, isHighlightColor, isPenColor, strokeColor} from "./inkColors.js";
import {pointToSegment, strokePath} from "./pdfAnnotations.js";

export const INK_UNIT = 100;
// Stroke widths in em, so they grow with the text.
export const inkWidths = {pen: 0.11, highlight: 1.05};
// Per passage or question: strokes (handwritten working takes many short ones), samples in one
// stroke, and samples across all strokes.
export const inkLimits = {strokes: 500, points: 1500, total: 30000};
const coordinateLimit = 200_000;
const minimumStep = 6;
const eraserRadius = 0.45;
// A stroke drawn when the box was more than this much wider or narrower may sit off its words.
const widthTolerance = 50;

export function inkStorageKey(passageStorageKey) {
  return passageStorageKey + ":ink";
}

function validStroke(stroke) {
  return Boolean(stroke) && typeof stroke.id === "string" && stroke.id.length > 0 && stroke.id.length <= 64 &&
    Object.hasOwn(inkWidths, stroke.tool) &&
    Number.isInteger(stroke.w) && stroke.w >= INK_UNIT && stroke.w <= coordinateLimit &&
    Array.isArray(stroke.points) && stroke.points.length >= 2 && stroke.points.length % 2 === 0 &&
    stroke.points.length <= inkLimits.points * 2 &&
    stroke.points.every((value, index) => Number.isInteger(value) && value >= (index % 2 ? 0 : -coordinateLimit) && value <= coordinateLimit);
}

export function readPassageInk(storage, key) {
  try {
    const saved = JSON.parse(storage.getItem(key) || "null");
    if (!Array.isArray(saved?.strokes)) return [];
    const strokes = [];
    let total = 0;
    for (const stroke of saved.strokes) {
      if (strokes.length >= inkLimits.strokes) break;
      if (!validStroke(stroke)) continue;
      total += stroke.points.length / 2;
      if (total > inkLimits.total) break;
      const color = strokeColor(stroke);
      strokes.push({id: stroke.id, tool: stroke.tool, w: stroke.w, points: stroke.points, ...color && {color}});
    }
    return strokes;
  } catch {
    return [];
  }
}

export function writePassageInk(storage, key, strokes) {
  try {
    if (strokes.length) storage.setItem(key, JSON.stringify({v: 1, strokes}));
    else storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

// The box an ink layer takes pointers in, measured from its text box: `left` and `top` are where
// x and y are 0, and a point is kept between `from` and `to` across (client px) and within
// `height` down. A layer that reaches into the margin left of its text starts before its origin.
export function inkBounds(layer) {
  const box = layer.getBoundingClientRect();
  const origin = layer.parentElement?.getBoundingClientRect().left ?? box.left;
  return {left: origin, top: box.top, width: box.width, height: box.height, from: box.left, to: box.right};
}

// A pointer position inside the layer, in hundredths of an em from the text box's top-left.
export function inkPoint(event, bounds, fontSize) {
  const scale = INK_UNIT / fontSize;
  const from = bounds.from ?? bounds.left;
  const to = bounds.to ?? bounds.left + bounds.width;
  const x = Math.min(to, Math.max(from, event.clientX)) - bounds.left;
  const y = Math.min(bounds.height, Math.max(0, event.clientY - bounds.top));
  return [Math.round(x * scale), Math.round(y * scale)];
}

export function inkBoxWidth(pixels, fontSize) {
  return Math.round(pixels / fontSize * INK_UNIT);
}

export function inkPointCount(strokes) {
  return strokes.reduce((total, stroke) => total + stroke.points.length / 2, 0);
}

// How many samples a new stroke may hold; 0 when the passage is full.
export function inkBudget(strokes) {
  if (strokes.length >= inkLimits.strokes) return 0;
  return Math.max(0, Math.min(inkLimits.points, inkLimits.total - inkPointCount(strokes)));
}

// Adds a sample unless it sits on the previous one. Returns false once the stroke is full.
export function appendInkPoint(points, point, budget = inkLimits.points) {
  const count = points.length;
  if (count && Math.hypot(point[0] - points[count - 2], point[1] - points[count - 1]) < minimumStep) return true;
  if (count / 2 >= budget) return false;
  points.push(point[0], point[1]);
  return true;
}

// SVG path data in em.
export function inkPath(points) {
  return strokePath(points, 1 / INK_UNIT, 1 / INK_UNIT);
}

const boxes = new WeakMap();
function strokeBox(stroke) {
  let box = boxes.get(stroke);
  if (!box) {
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let index = 0; index < stroke.points.length; index += 2) {
      box[0] = Math.min(box[0], stroke.points[index]);
      box[1] = Math.min(box[1], stroke.points[index + 1]);
      box[2] = Math.max(box[2], stroke.points[index]);
      box[3] = Math.max(box[3], stroke.points[index + 1]);
    }
    boxes.set(stroke, box);
  }
  return box;
}

export function inkHits(stroke, point) {
  const radius = (eraserRadius + inkWidths[stroke.tool] / 2) * INK_UNIT;
  const [left, top, right, bottom] = strokeBox(stroke);
  if (point[0] < left - radius || point[0] > right + radius || point[1] < top - radius || point[1] > bottom + radius) return false;
  const points = stroke.points;
  for (let index = 0; index < points.length; index += 2) {
    const next = Math.min(index + 2, points.length - 2);
    if (pointToSegment(point[0], point[1], points[index], points[index + 1], points[next], points[next + 1]) <= radius) return true;
  }
  return false;
}

// The strokes left after the eraser moves from one point to the next. The path is sampled so a
// quick swipe still erases what it crosses.
export function eraseAlong(strokes, from, to) {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.min(200, Math.max(1, Math.ceil(distance / (eraserRadius * INK_UNIT))));
  let remaining = strokes;
  for (let step = 1; step <= steps && remaining.length; step++) {
    const ratio = step / steps;
    const sample = [from[0] + (to[0] - from[0]) * ratio, from[1] + (to[1] - from[1]) * ratio];
    remaining = remaining.filter(stroke => !inkHits(stroke, sample));
  }
  return remaining.length === strokes.length ? strokes : remaining;
}

// The text marks left after the eraser moves from one point to the next. `boxes` holds, for each
// mark, the rectangles its text covers ([left, top, right, bottom] in ink units, like the points).
export function eraseMarksAlong(marks, boxes, from, to) {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.min(200, Math.max(1, Math.ceil(distance / (eraserRadius * INK_UNIT))));
  const radius = eraserRadius * INK_UNIT;
  const touched = (rects, point) => rects.some(([left, top, right, bottom]) =>
    point[0] >= left - radius && point[0] <= right + radius && point[1] >= top - radius && point[1] <= bottom + radius);
  const hit = new Set();
  for (let step = 0; step <= steps; step++) {
    const ratio = step / steps;
    const sample = [from[0] + (to[0] - from[0]) * ratio, from[1] + (to[1] - from[1]) * ratio];
    marks.forEach((mark, index) => {
      if (!hit.has(index) && touched(boxes[index] ?? [], sample)) hit.add(index);
    });
  }
  return hit.size ? marks.filter((_, index) => !hit.has(index)) : marks;
}

// True when a stroke was drawn while the text box had a noticeably different width in em,
// which happens on narrow screens where the box cannot reach its full width.
export function inkWidthChanged(strokes, width) {
  return width > 0 && strokes.some(stroke => Math.abs(stroke.w - width) > widthTolerance);
}

export const PASSAGE_TOOLS = ["select", "pen", "highlight", "erase"];
// Text sizes in px; the attempt sheet scales everything under the note tools by size / 18.
export const READING_SIZES = [16, 18, 20, 22];
export const BASE_READING_SIZE = 18;
const historyLimit = 50;

// Shared by every note surface on the attempt screen (a passage, a question with its choices).
// Each surface keeps its own undo and redo stacks; a global clock lets Ctrl+Z pick the most
// recent action among the surfaces on screen. The stacks outlive a surface's component, since
// moving between questions remounts it. The text size and the pen and highlighter colours are
// shared too.
export function createPassageTools() {
  let tool = "select";
  let size = BASE_READING_SIZE;
  let penColor = DEFAULT_PEN_COLOR;
  let highlightColor = DEFAULT_HIGHLIGHT_COLOR;
  let clock = 0;
  let version = 0;
  const listeners = new Set();
  const mounted = new Map();
  const sheets = new Map();
  const histories = new Map();
  const changed = () => {
    version++;
    for (const listener of listeners) listener();
  };
  const stacks = key => histories.get(key) ?? {undo: [], redo: []};

  function latest(kind, key) {
    if (key !== undefined) {
      const entry = mounted.has(key) ? stacks(key)[kind].at(-1) : undefined;
      return entry ? {key, entry} : null;
    }
    let found = null;
    for (const candidate of mounted.keys()) {
      const entry = stacks(candidate)[kind].at(-1);
      if (entry && (!found || entry.at > found.entry.at)) found = {key: candidate, entry};
    }
    return found;
  }

  function shift(from, to, key) {
    const target = latest(from, key);
    if (!target) return false;
    const targets = [target];
    // One gesture can write on both open surfaces. Move their pieces through history together.
    if (key === undefined && target.entry.group) {
      for (const other of mounted.keys()) {
        if (other === target.key) continue;
        const entry = stacks(other)[from].at(-1);
        if (entry?.group === target.entry.group) targets.push({key: other, entry});
      }
    }
    const at = ++clock;
    for (const {key: sheetKey, entry} of targets) {
      const history = stacks(sheetKey);
      const sheet = from === "undo" ? entry.before : entry.after;
      histories.set(sheetKey, {[from]: history[from].slice(0, -1), [to]: [...history[to], {...entry, at}]});
      sheets.set(sheetKey, sheet);
      mounted.get(sheetKey).apply(sheet);
    }
    changed();
    return true;
  }

  function setTool(next) {
    if (!PASSAGE_TOOLS.includes(next) || next === tool) return false;
    tool = next;
    changed();
    return true;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
    tool: () => tool,
    setTool,
    size: () => size,
    setSize(next) {
      if (!READING_SIZES.includes(next) || next === size) return false;
      size = next;
      changed();
      return true;
    },
    penColor: () => penColor,
    setPenColor(next) {
      if (!isPenColor(next) || next === penColor) return false;
      penColor = next;
      changed();
      return true;
    },
    highlightColor: () => highlightColor,
    setHighlightColor(next) {
      if (!isHighlightColor(next) || next === highlightColor) return false;
      highlightColor = next;
      changed();
      return true;
    },
    // Pressing a tool's key again goes back to selecting text.
    toggleTool: next => setTool(tool === next ? "select" : next),
    surfaces: () => mounted.size,
    // The last sheet this session saw for a passage, so a remounted passage matches its history.
    sheet: key => sheets.get(key),
    mount(key, handle, sheet) {
      mounted.set(key, handle);
      if (!sheets.has(key)) sheets.set(key, sheet);
      changed();
      return () => {
        if (mounted.get(key) === handle) mounted.delete(key);
        changed();
      };
    },
    record(key, before, after, group) {
      for (const [other, history] of histories) {
        if (history.redo.length) histories.set(other, {...history, redo: []});
      }
      const history = stacks(key);
      histories.set(key, {undo: [...history.undo.slice(1 - historyLimit), {before, after, group, at: ++clock}], redo: []});
      sheets.set(key, after);
      changed();
    },
    canUndo: key => Boolean(latest("undo", key)),
    canRedo: key => Boolean(latest("redo", key)),
    undo: key => shift("undo", "redo", key),
    redo: key => shift("redo", "undo", key),
    // Highlights the text selected in whichever surface holds it; `remembered` also accepts the
    // selection a surface last saw, for a button press that cleared it.
    markSelection(remembered = false) {
      for (const handle of mounted.values()) {
        if (handle.markSelection?.(remembered)) return true;
      }
      return false;
    },
  };
}
