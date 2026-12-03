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

// The colour this browser picked last.
export function readSavedPenColor(storage = browserStorage()) {
  try {
    const saved = storage?.getItem(penColorKey);
    return isPenColor(saved) ? saved : DEFAULT_PEN_COLOR;
  } catch {
    return DEFAULT_PEN_COLOR;
  }
}

export function savePenColor(key, storage = browserStorage()) {
  try {
    if (key === DEFAULT_PEN_COLOR) storage?.removeItem(penColorKey);
    else storage?.setItem(penColorKey, key);
  } catch {
    // The colour still applies on this screen.
  }
}

// The stroke's colour key worth keeping: only pen strokes have one, and only a known one.
export const strokeColor = stroke => stroke.tool === "pen" && isPenColor(stroke.color) ? stroke.color : undefined;
