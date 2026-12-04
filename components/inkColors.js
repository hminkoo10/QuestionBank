// Pen colours offered on the attempt screen, for written exams and PDF exams alike. A stroke
// stores the colour's key, so the palette can be retuned without rewriting saved notes; a
// stroke without a known key (one saved before colours existed) is drawn in the default.

export const PEN_COLORS = [
  ["navy", "남색", "#23396e"],
  ["black", "검정", "#1e232c"],
  ["red", "빨강", "#d1342b"],
  ["blue", "파랑", "#1b62d6"],
  ["green", "초록", "#16834a"],
];
export const DEFAULT_PEN_COLOR = "navy";
const penColorKey = "qb:exam-pen-color";

// Highlighter colours: the stroke's colour (drawn half see-through) and the softer background of
// text marked with 선택한 글 표시. A mark or stroke saved before colours existed is yellow.
export const HIGHLIGHT_COLORS = [
  ["yellow", "노랑", "#ffd336", "#ffeeb0"],
  ["green", "연두", "#7ed957", "#d6f5c6"],
  ["pink", "분홍", "#ff7eb6", "#ffd9ea"],
  ["blue", "하늘", "#5cc8ff", "#cdeeff"],
  ["orange", "주황", "#ffa53d", "#ffe2c0"],
];
export const DEFAULT_HIGHLIGHT_COLOR = "yellow";
const highlightColorKey = "qb:exam-highlight-color";
const highlights = new Map(HIGHLIGHT_COLORS.map(([key, name, value, mark]) => [key, {name, value, mark}]));
export const isHighlightColor = key => highlights.has(key);
export const highlightColorValue = key => (highlights.get(key) ?? highlights.get(DEFAULT_HIGHLIGHT_COLOR)).value;
export const highlightColorName = key => (highlights.get(key) ?? highlights.get(DEFAULT_HIGHLIGHT_COLOR)).name;
const values = new Map(PEN_COLORS.map(([key, , value]) => [key, value]));
const names = new Map(PEN_COLORS.map(([key, name]) => [key, name]));

export const isPenColor = key => values.has(key);
export const penColorValue = key => values.get(key) ?? values.get(DEFAULT_PEN_COLOR);
export const penColorName = key => names.get(key) ?? names.get(DEFAULT_PEN_COLOR);

// Reading localStorage itself throws where the browser blocks site data.
const browserStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function readSaved(storage, storageKey, known, fallback) {
  try {
    const saved = storage?.getItem(storageKey);
    return known(saved) ? saved : fallback;
  } catch {
    return fallback;
  }
}

function save(storage, storageKey, key, fallback) {
  try {
    if (key === fallback) storage?.removeItem(storageKey);
    else storage?.setItem(storageKey, key);
  } catch {
    // The colour still applies on this screen.
  }
}

// The colours this browser picked last.
export const readSavedPenColor = (storage = browserStorage()) => readSaved(storage, penColorKey, isPenColor, DEFAULT_PEN_COLOR);
export const savePenColor = (key, storage = browserStorage()) => save(storage, penColorKey, key, DEFAULT_PEN_COLOR);
export const readSavedHighlightColor = (storage = browserStorage()) => readSaved(storage, highlightColorKey, isHighlightColor, DEFAULT_HIGHLIGHT_COLOR);
export const saveHighlightColor = (key, storage = browserStorage()) => save(storage, highlightColorKey, key, DEFAULT_HIGHLIGHT_COLOR);

// The stroke's colour key worth keeping: a known pen colour on a pen stroke, a known highlighter
// colour on a highlighter stroke.
export const strokeColor = stroke => stroke.tool === "pen" && isPenColor(stroke.color) ? stroke.color
  : stroke.tool === "highlight" && isHighlightColor(stroke.color) ? stroke.color : undefined;
// The colour a stroke is drawn in.
export const strokeColorValue = stroke => stroke.tool === "pen" ? penColorValue(stroke.color) : highlightColorValue(stroke.color);
