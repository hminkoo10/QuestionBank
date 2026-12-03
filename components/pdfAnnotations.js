const resolution = 4096;
export const viewWidth = 1024;
export const noteTools = {pen: 2.7, highlight: 19};
const prefix = "qbank-pdf-notes-v1:";

export function annotationStorageKey(attempt, page) {
  return prefix + encodeURIComponent(attempt) + ":" + page;
}

export function readPageNotes(storage, key) {
  try {
    const strokes = JSON.parse(storage.getItem(key) || "[]");
    if (!Array.isArray(strokes)) return [];
    return strokes.filter(stroke => (
      stroke && typeof stroke.id === "string" && Object.hasOwn(noteTools, stroke.tool) &&
      Array.isArray(stroke.points) && stroke.points.length >= 2 && stroke.points.length % 2 === 0 &&
      stroke.points.every(value => Number.isInteger(value) && value >= 0 && value <= resolution)
    ));
  } catch {
    return [];
  }
}

export function writePageNotes(storage, key, strokes) {
  try {
    if (strokes.length) storage.setItem(key, JSON.stringify(strokes));
    else storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function pointerPoint(event, bounds) {
  const coordinate = (position, start, size) => Math.round(resolution * Math.min(1, Math.max(0, (position - start) / size)));
  return [coordinate(event.clientX, bounds.left, bounds.width), coordinate(event.clientY, bounds.top, bounds.height)];
}

export function appendNotePoint(points, point) {
  const previousX = points[points.length - 2];
  const previousY = points[points.length - 1];
  if (!points.length || Math.hypot(point[0] - previousX, point[1] - previousY) >= 3) points.push(...point);
}

export function notePath(points, viewHeight) {
  return strokePath(points, viewWidth / resolution, viewHeight / resolution);
}

// A smooth SVG path through flat [x, y, x, y, …] points, scaled into the drawing's units.
export function strokePath(points, scaleX, scaleY) {
  const x = index => points[index] * scaleX;
  const y = index => points[index + 1] * scaleY;
  let data = "M " + x(0) + " " + y(0);
  if (points.length === 2) return data + " l 0.01 0";
  for (let index = 2; index < points.length - 2; index += 2) {
    const next = index + 2;
    data += " Q " + x(index) + " " + y(index) + " " + (x(index) + x(next)) / 2 + " " + (y(index) + y(next)) / 2;
  }
  return data + " L " + x(points.length - 2) + " " + y(points.length - 2);
}

export function pointToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const span = dx * dx + dy * dy;
  const fraction = span ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / span)) : 0;
  return Math.hypot(px - ax - fraction * dx, py - ay - fraction * dy);
}

export function intersectsNote(stroke, point, viewHeight) {
  const scaleX = viewWidth / resolution;
  const scaleY = viewHeight / resolution;
  const px = point[0] * scaleX;
  const py = point[1] * scaleY;
  const radius = 12 + noteTools[stroke.tool] / 2;
  for (let index = 0; index < stroke.points.length; index += 2) {
    const next = Math.min(index + 2, stroke.points.length - 2);
    if (pointToSegment(
      px, py,
      stroke.points[index] * scaleX, stroke.points[index + 1] * scaleY,
      stroke.points[next] * scaleX, stroke.points[next + 1] * scaleY,
    ) <= radius) return true;
  }
  return false;
}
