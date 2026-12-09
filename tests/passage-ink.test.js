import assert from "node:assert/strict";
import test from "node:test";
import {
  BASE_READING_SIZE, READING_SIZES, appendInkPoint, createPassageTools, eraseAlong, eraseMarksAlong, inkBudget, inkHits, inkLimits, inkPath, inkPoint, inkStorageKey,
  inkWidthChanged, readPassageInk, writePassageInk,
} from "../components/passageInk.js";
import {attemptShortcut, isTypingTarget} from "../components/examShortcuts.js";
import {glideInkPan, holdStylus, moveInkPan, notePen, scrollBoxBy, startInkPan, stopInkGlide} from "../components/touchInk.js";
import {clipInkLine} from "../components/splitInk.js";
import {
  DEFAULT_HIGHLIGHT_COLOR, DEFAULT_PEN_COLOR, HIGHLIGHT_COLORS, PEN_COLORS, highlightColorValue, penColorValue, readSavedHighlightColor, readSavedPenColor,
  saveHighlightColor, savePenColor, strokeColorValue,
} from "../components/inkColors.js";

const memoryStorage = () => {
  const data = new Map();
  return {data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key)};
};

test("passage touch scrolling continues on the page with only the movement beyond the pane", (t) => {
  const page = [];
  const previous = globalThis.window;
  globalThis.window = {scrollBy: (x, y) => page.push([x, y])};
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const box = {
    scrollTop: 200,
    scrollHeight: 400,
    clientHeight: 100,
    scrollBy(_, y) { this.scrollTop = Math.min(300, Math.max(0, this.scrollTop + y)); },
  };
  scrollBoxBy(box, 0, 60, {chainVertical: true});
  assert.equal(box.scrollTop, 260);
  assert.deepEqual(page, []);
  scrollBoxBy(box, 8, 60, {chainVertical: true});
  assert.equal(box.scrollTop, 300);
  assert.deepEqual(page, [[0, 20]]);
  box.scrollTop = 10;
  scrollBoxBy(box, 0, -44, {chainVertical: true});
  assert.equal(box.scrollTop, 0);
  assert.deepEqual(page, [[0, 20], [0, -34]]);
  scrollBoxBy(box, 0, -30);
  assert.deepEqual(page, [[0, 20], [0, -34]], "contained viewers keep their scroll behavior");
});

test("a detected Pencil does not cancel a known finger touch", () => {
  notePen({pointerType: "pen"});
  const wasPrevented = (touchType, control = null) => {
    let prevented = false;
    holdStylus({
      changedTouches: [{touchType}], cancelable: true, target: {closest: () => control},
      preventDefault() { prevented = true; },
    });
    return prevented;
  };
  assert.equal(wasPrevented("direct"), false);
  assert.equal(wasPrevented("stylus"), true);
  assert.equal(wasPrevented(undefined), true, "a recent pen pointer identifies untyped touches");
  assert.equal(wasPrevented("stylus", {}), false, "a stylus can still press a control");
});

test("a quick ink scroll keeps moving briefly and stops on the next pointer press", (t) => {
  const scrolls = [];
  const frames = new Map();
  const listeners = new Map();
  let sequence = 0;
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const previous = globalThis.window;
  const owner = {};
  globalThis.window = {
    scrollBy: (x, y) => scrolls.push([x, y]),
    requestAnimationFrame(callback) { frames.set(++sequence, callback); return sequence; },
    cancelAnimationFrame: (id) => frames.delete(id),
    addEventListener: (type, callback) => listeners.set(type, callback),
    removeEventListener: (type) => listeners.delete(type),
  };
  t.after(() => {
    stopInkGlide(owner);
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const down = {currentTarget: {setPointerCapture() {}}, pointerId: 1, clientX: 20, clientY: 80, preventDefault() {}};
  const pan = startInkPan(down, {x: 20, y: 80}, 1);
  now = 16;
  moveInkPan(pan, {x: 20, y: 60}, {...down, clientY: 60});
  assert.deepEqual(scrolls, [[0, 20]]);
  glideInkPan(owner, pan);
  const [[id, nextFrame]] = frames.entries();
  frames.delete(id);
  now = 32;
  nextFrame(now);
  assert(scrolls[1][1] > 0, "the same direction continues after release");
  assert.equal(frames.size, 1);
  listeners.get("pointerdown")();
  assert.equal(frames.size, 0);
  assert.equal(listeners.size, 0);
});

test("passage ink is stored in em, so it stays on the same words at every text size", () => {
  const small = inkPoint({clientX: 108, clientY: 236}, {left: 20, top: 20, width: 608, height: 900}, 16);
  const large = inkPoint({clientX: 131, clientY: 317}, {left: 10, top: 20, width: 836, height: 1237.5}, 22);
  assert.deepEqual(small, [550, 1350]);
  assert.deepEqual(large, small);
  // Points outside the box are clamped to its edges.
  assert.deepEqual(inkPoint({clientX: 0, clientY: 2000}, {left: 20, top: 20, width: 608, height: 900}, 16), [0, 5625]);
  // A question's layer on the attempt paper reaches into the blank margins: left of the text box
  // x is negative, right of it past the width, and still clamped to the layer's own edges.
  const margins = {left: 120, top: 20, width: 800, height: 900, from: 40, to: 840};
  assert.deepEqual(inkPoint({clientX: 56, clientY: 36}, margins, 16), [-400, 100]);
  assert.deepEqual(inkPoint({clientX: 776, clientY: 36}, margins, 16), [4100, 100]);
  assert.deepEqual(inkPoint({clientX: 0, clientY: 36}, margins, 16), [-500, 100]);
  assert.deepEqual(inkPoint({clientX: 900, clientY: 36}, margins, 16), [4500, 100]);
  assert.match(inkPath([100, 200, 300, 200, 500, 260]), /^M 1 2 Q 3 2 4 2\.3 L 5 2\.6$/);
});

test("strokes are validated and capped when read back", () => {
  const storage = memoryStorage();
  const key = inkStorageKey("qb:exam-passage:attempt:p1");
  assert.equal(key, "qb:exam-passage:attempt:p1:ink");
  const good = {id: "a", tool: "pen", w: 3800, points: [10, 20, 30, 40]};
  assert(writePassageInk(storage, key, [good]));
  assert.deepEqual(readPassageInk(storage, key), [good]);
  storage.setItem(key, JSON.stringify({v: 1, strokes: [
    good,
    {id: "b", tool: "marker", w: 3800, points: [1, 2]},
    {id: "c", tool: "pen", w: 3800, points: [1, 2, 3]},
    {id: "d", tool: "pen", w: 3800, points: [1.5, 2]},
    {id: "e", tool: "pen", w: 3800, points: [1, -2]},
    {id: "m", tool: "pen", w: 3800, points: [-250, 2, -10, 40]},
    {id: "f", tool: "highlight", points: [1, 2]},
    {id: 7, tool: "pen", w: 3800, points: [1, 2]},
    {id: "g", tool: "highlight", w: 3800, points: [1, 2], extra: "dropped"},
  ]}));
  // A stroke in the left margin (negative x) is kept; nothing is ever above the text box.
  assert.deepEqual(readPassageInk(storage, key).map(stroke => stroke.id), ["a", "m", "g"]);
  assert.deepEqual(Object.keys(readPassageInk(storage, key)[2]), ["id", "tool", "w", "points"]);
  storage.setItem(key, "{not json");
  assert.deepEqual(readPassageInk(storage, key), []);
  storage.setItem(key, JSON.stringify({strokes: Array.from({length: inkLimits.strokes + 20}, (_, index) => ({...good, id: "s" + index}))}));
  assert.equal(readPassageInk(storage, key).length, inkLimits.strokes);
  assert(writePassageInk(storage, key, []));
  assert(!storage.data.has(key));
  assert(!writePassageInk({setItem() { throw new Error("quota"); }}, key, [good]));
});

test("a pen stroke keeps a known colour, and older or tampered strokes fall back to the default", () => {
  const storage = memoryStorage();
  const key = inkStorageKey("qb:exam-passage:attempt:sheet:q1");
  storage.setItem(key, JSON.stringify({v: 1, strokes: [
    {id: "red", tool: "pen", w: 3800, points: [1, 2], color: "red"},
    {id: "old", tool: "pen", w: 3800, points: [1, 2]},
    {id: "odd", tool: "pen", w: 3800, points: [1, 2], color: "url(#x)"},
    {id: "marker", tool: "highlight", w: 3800, points: [1, 2], color: "red"},
  ]}));
  const strokes = readPassageInk(storage, key);
  assert.deepEqual(strokes.map(stroke => [stroke.id, stroke.color]), [["red", "red"], ["old", undefined], ["odd", undefined], ["marker", undefined]]);
  assert(!Object.hasOwn(strokes[1], "color"));
  assert.equal(penColorValue(strokes[0].color), "#d1342b");
  assert.equal(penColorValue(strokes[1].color), penColorValue(DEFAULT_PEN_COLOR));
  assert.equal(penColorValue("url(#x)"), penColorValue(DEFAULT_PEN_COLOR));
});

test("a highlighter stroke keeps a highlighter colour; the colour is shared and remembered", () => {
  const storage = memoryStorage();
  const key = inkStorageKey("qb:exam-passage:attempt:sheet:q2");
  storage.setItem(key, JSON.stringify({v: 1, strokes: [
    {id: "pink", tool: "highlight", w: 3800, points: [1, 2], color: "pink"},
    {id: "old", tool: "highlight", w: 3800, points: [1, 2]},
    {id: "pen-only", tool: "highlight", w: 3800, points: [1, 2], color: "navy"},
  ]}));
  const strokes = readPassageInk(storage, key);
  assert.deepEqual(strokes.map(stroke => stroke.color), ["pink", undefined, undefined]);
  assert.equal(strokeColorValue(strokes[0]), "#ff7eb6");
  assert.equal(strokeColorValue(strokes[1]), highlightColorValue(DEFAULT_HIGHLIGHT_COLOR));
  assert.equal(strokeColorValue({tool: "pen", color: "red"}), "#d1342b");
  assert.equal(HIGHLIGHT_COLORS.length, 5);

  const tools = createPassageTools();
  assert.equal(tools.highlightColor(), DEFAULT_HIGHLIGHT_COLOR);
  assert.equal(tools.setHighlightColor("green"), true);
  assert.equal(tools.setHighlightColor("navy"), false, "a pen colour is not a highlighter colour");
  assert.equal(tools.highlightColor(), "green");

  const saved = memoryStorage();
  assert.equal(readSavedHighlightColor(saved), DEFAULT_HIGHLIGHT_COLOR);
  saveHighlightColor("blue", saved);
  assert.equal(readSavedHighlightColor(saved), "blue");
  saveHighlightColor(DEFAULT_HIGHLIGHT_COLOR, saved);
  assert.equal(saved.data.size, 0, "the default is not stored");
});

test("the eraser takes away the text marks it passes over", () => {
  const marks = [{start: 0, end: 5}, {start: 10, end: 20, color: "pink"}, {start: 30, end: 40}];
  // Each mark's text, in ink units: the first on one line, the second over two lines.
  const boxes = [[[0, 0, 500, 150]], [[600, 0, 1200, 150], [0, 200, 300, 350]], [[0, 400, 900, 550]]];
  assert.equal(eraseMarksAlong(marks, boxes, [2000, 2000], [2100, 2000]), marks, "nothing touched keeps the same list");
  assert.deepEqual(eraseMarksAlong(marks, boxes, [100, 260], [150, 270]), [marks[0], marks[2]], "the second line of a mark is part of it");
  // A fast swipe across all three lines takes every mark.
  assert.deepEqual(eraseMarksAlong(marks, boxes, [100, 0], [100, 600]), []);
});

test("the pen colour is shared like the tool and remembered by the browser", () => {
  const tools = createPassageTools();
  let calls = 0;
  tools.subscribe(() => calls++);
  assert.equal(tools.penColor(), DEFAULT_PEN_COLOR);
  assert(tools.setPenColor("blue"));
  assert.equal(tools.penColor(), "blue");
  assert(!tools.setPenColor("blue"));
  assert(!tools.setPenColor("#ff00ff"));
  assert.equal(calls, 1);

  const storage = memoryStorage();
  assert.equal(readSavedPenColor(storage), DEFAULT_PEN_COLOR);
  savePenColor("green", storage);
  assert.equal(readSavedPenColor(storage), "green");
  // The default needs no entry, and a tampered entry reads as the default.
  savePenColor(DEFAULT_PEN_COLOR, storage);
  assert.equal(storage.data.size, 0);
  storage.setItem("qb:exam-pen-color", "purple");
  assert.equal(readSavedPenColor(storage), DEFAULT_PEN_COLOR);
  assert.equal(readSavedPenColor({getItem() { throw new Error("blocked"); }}), DEFAULT_PEN_COLOR);
  savePenColor("red", {setItem() { throw new Error("quota"); }});
  assert.equal(new Set(PEN_COLORS.map(([color]) => color)).size, PEN_COLORS.length);
});

test("a stroke stops growing at its budget and a full passage refuses new strokes", () => {
  const points = [];
  assert(appendInkPoint(points, [0, 0], 2));
  assert(appendInkPoint(points, [2, 2], 2));
  assert.deepEqual(points, [0, 0]);
  assert(appendInkPoint(points, [100, 0], 2));
  assert(!appendInkPoint(points, [200, 0], 2));
  assert.deepEqual(points, [0, 0, 100, 0]);
  assert.equal(inkBudget([]), inkLimits.points);
  const big = {id: "x", tool: "pen", w: 3800, points: new Array(inkLimits.points * 2).fill(0)};
  assert.equal(inkBudget(Array.from({length: inkLimits.total / inkLimits.points}, () => big)), 0);
  assert.equal(inkBudget(Array.from({length: inkLimits.strokes}, () => ({...big, points: [0, 0]}))), 0);
});

test("the eraser removes whole strokes it crosses, even on a fast swipe", () => {
  const pen = {id: "pen", tool: "pen", w: 3800, points: [100, 500, 1500, 500]};
  const marker = {id: "marker", tool: "highlight", w: 3800, points: [100, 900, 1500, 900]};
  assert(inkHits(pen, [800, 540]));
  assert(!inkHits(pen, [800, 700]));
  // The highlighter is thicker, so the eraser reaches it from further away.
  assert(inkHits(marker, [800, 900 + 90]));
  const strokes = [pen, marker];
  assert.equal(eraseAlong(strokes, [800, 0], [800, 100]), strokes);
  assert.deepEqual(eraseAlong(strokes, [800, 0], [800, 2000]), []);
  assert.deepEqual(eraseAlong(strokes, [2000, 0], [2000, 2000]).map(stroke => stroke.id), ["pen", "marker"]);
});

test("a stroke drawn at another box width is flagged", () => {
  const stroke = {id: "a", tool: "pen", w: 3800, points: [0, 0]};
  assert(!inkWidthChanged([stroke], 3800));
  assert(!inkWidthChanged([stroke], 3830));
  assert(inkWidthChanged([stroke], 2000));
  assert(!inkWidthChanged([stroke], 0));
  assert(!inkWidthChanged([], 2000));
});

test("clipping a fast stroke leaves both sides meeting at the same boundary point", () => {
  const from = {clientX: 10, clientY: 0};
  const to = {clientX: 50, clientY: 20};
  const left = {left: 0, right: 30, top: 0, bottom: 30};
  const right = {left: 30, right: 70, top: 0, bottom: 30};
  const seam = {clientX: 30, clientY: 10};
  assert.deepEqual(clipInkLine(from, to, left), {start: from, end: seam, keepsGoing: false});
  assert.deepEqual(clipInkLine(from, to, right), {start: seam, end: to, keepsGoing: true});
  assert.deepEqual(clipInkLine(to, from, right), {start: to, end: seam, keepsGoing: false});
  assert.equal(clipInkLine(from, to, {...left, top: 14, bottom: 6}), null);
});

test("undo and redo move both visible pieces of a crossing stroke together", () => {
  const tools = createPassageTools();
  const visible = {};
  const empty = {marks: [], strokes: []};
  const older = {marks: [], strokes: [{id: "older"}]};
  tools.mount("passage", {apply: sheet => { visible.passage = sheet; }}, empty);
  tools.mount("question", {apply: sheet => { visible.question = sheet; }}, empty);
  tools.record("passage", empty, older);

  const gesture = Symbol();
  const left = {marks: [], strokes: [...older.strokes, {id: "left"}]};
  const right = {marks: [], strokes: [{id: "right"}]};
  tools.record("passage", older, left, gesture);
  tools.record("question", empty, right, gesture);

  assert(tools.undo());
  assert.deepEqual(visible, {passage: older, question: empty});
  assert(tools.redo());
  assert.deepEqual(visible, {passage: left, question: right});
});

test("undo and redo follow the latest action across the passages on screen", () => {
  const tools = createPassageTools();
  const shown = {};
  const handle = key => ({apply: sheet => { shown[key] = sheet; }, markSelection: () => key === "b"});
  const empty = {marks: [], strokes: []};
  const unmountA = tools.mount("a", handle("a"), empty);
  tools.mount("b", handle("b"), empty);
  const a1 = {marks: [{start: 0, end: 4}], strokes: []};
  const b1 = {marks: [], strokes: [{id: "s"}]};
  const a2 = {marks: a1.marks, strokes: [{id: "t"}]};
  tools.record("a", empty, a1);
  tools.record("b", empty, b1);
  tools.record("a", a1, a2);
  assert(tools.canUndo() && !tools.canRedo());
  assert(tools.undo());
  assert.equal(shown.a, a1);
  assert(tools.undo());
  assert.equal(shown.b, empty);
  assert(tools.canRedo("b") && tools.canRedo("a"));
  // Redo replays the most recently undone action first.
  assert(tools.redo());
  assert.equal(shown.b, b1);
  // The toolbar's buttons act on their own passage.
  assert(tools.undo("a"));
  assert.equal(shown.a, empty);
  assert(!tools.undo("a"));
  // A new action clears every redo stack.
  tools.record("b", b1, empty);
  assert(!tools.canRedo());
  // A passage that is off screen keeps its history but is skipped until it returns.
  tools.redo();
  unmountA();
  tools.record("b", empty, b1);
  assert.equal(tools.surfaces(), 1);
  assert(tools.undo());
  assert.equal(shown.b, empty);
  assert(tools.undo());
  assert.equal(shown.b, b1);
  assert.equal(tools.sheet("a"), empty);
  assert(tools.markSelection());
});

test("the tool is shared and its key toggles back to selecting", () => {
  const tools = createPassageTools();
  let calls = 0;
  tools.subscribe(() => calls++);
  assert.equal(tools.tool(), "select");
  assert(tools.toggleTool("pen"));
  assert.equal(tools.tool(), "pen");
  assert(tools.toggleTool("pen"));
  assert.equal(tools.tool(), "select");
  assert(!tools.setTool("select"));
  assert(!tools.setTool("laser"));
  assert.equal(calls, 2);
});

test("the text size is shared by every surface and only takes the offered sizes", () => {
  const tools = createPassageTools();
  let calls = 0;
  tools.subscribe(() => calls++);
  assert.equal(tools.size(), BASE_READING_SIZE);
  assert(tools.setSize(22));
  assert.equal(tools.size(), 22);
  assert(!tools.setSize(22));
  // A missing or tampered saved size changes nothing.
  for (const size of [0, Number.NaN, 19, 40]) assert(!tools.setSize(size));
  // Stepping through the sizes from 22 changes it each time.
  assert.deepEqual(READING_SIZES.filter(size => tools.setSize(size)), [16, 18, 20, 22]);
  assert.equal(calls, 5);
});

test("marking a selection asks each surface, passing on whether a remembered selection counts", () => {
  const tools = createPassageTools();
  const asked = [];
  tools.mount("passage", {apply() {}, markSelection: remembered => (asked.push(["passage", remembered]), false)}, {marks: [], strokes: []});
  tools.mount("question", {apply() {}, markSelection: remembered => (asked.push(["question", remembered]), remembered)}, {marks: [], strokes: []});
  assert(!tools.markSelection());
  assert(tools.markSelection(true));
  assert.deepEqual(asked, [["passage", false], ["question", false], ["passage", true], ["question", true]]);
});

test("attempt shortcuts map keys to actions and leave browser shortcuts alone", () => {
  const key = (value, extra = {}) => attemptShortcut({key: value, code: "", ...extra});
  assert.deepEqual(key("ArrowLeft"), {type: "move", step: -1});
  assert.equal(key("ArrowRight", {shiftKey: true}), null);
  assert.equal(key("ArrowLeft", {altKey: true}), null);
  assert.deepEqual(key("3"), {type: "choice", index: 2});
  assert.equal(key("0"), null);
  assert.deepEqual(key("F"), {type: "flag"});
  assert.deepEqual(key("h"), {type: "highlight"});
  assert.deepEqual(key("p"), {type: "tool", tool: "pen", toggle: true});
  assert.deepEqual(key("e"), {type: "tool", tool: "erase", toggle: true});
  assert.deepEqual(key("v"), {type: "tool", tool: "select"});
  assert.deepEqual(key("Escape"), {type: "tool", tool: "select"});
  // A Korean layout sends Hangul letters; the physical key still counts.
  assert.deepEqual(attemptShortcut({key: "ㅔ", code: "KeyP"}), {type: "tool", tool: "pen", toggle: true});
  assert.deepEqual(key("s", {ctrlKey: true}), {type: "save"});
  assert.deepEqual(key("z", {metaKey: true}), {type: "undo"});
  assert.deepEqual(key("Z", {ctrlKey: true, shiftKey: true}), {type: "redo"});
  assert.deepEqual(key("y", {ctrlKey: true}), {type: "redo"});
  assert.equal(key("p", {ctrlKey: true}), null);
  assert.equal(key("1", {ctrlKey: true}), null);
});

test("typing fields keep their keys while radios and buttons do not", () => {
  const element = (tag, attributes = {}) => ({
    tagName: tag, ...attributes,
    closest(selector) {
      if (selector === "input") return tag === "input" ? this : null;
      if (attributes.editable && selector.includes("contenteditable")) return this;
      return selector.split(",").some(part => part.trim() === tag) ? this : null;
    },
  });
  assert(isTypingTarget(element("textarea")));
  assert(isTypingTarget(element("select")));
  assert(isTypingTarget(element("input", {type: "text"})));
  assert(isTypingTarget(element("input", {type: "number"})));
  assert(isTypingTarget(element("div", {editable: true})));
  assert(!isTypingTarget(element("input", {type: "radio"})));
  assert(!isTypingTarget(element("input", {type: "checkbox"})));
  assert(!isTypingTarget(element("button")));
  assert(!isTypingTarget(null));
  assert(!isTypingTarget({}));
});
