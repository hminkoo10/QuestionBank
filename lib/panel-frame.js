// Where a floating window (the AI helper's chat) sits and how big it is, as the student moves it
// by its header or pulls one of its edges. A frame is {x, y, width, height} in CSS pixels from the
// window's top left; it always stays whole inside the window, a little in from its edges.

export const FRAME_MIN = Object.freeze({width: 320, height: 360});
export const FRAME_GAP = 8;

const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
const finite = value => typeof value === "number" && Number.isFinite(value);

// Keeps `frame` inside a `view` of {width, height}: no smaller than FRAME_MIN unless the window
// itself is, and moved back in if it hangs over an edge.
export function fitFrame(frame, view) {
  const room = {width: view.width - 2 * FRAME_GAP, height: view.height - 2 * FRAME_GAP};
  const width = Math.round(Math.min(clamp(frame.width, FRAME_MIN.width, room.width), room.width));
  const height = Math.round(Math.min(clamp(frame.height, FRAME_MIN.height, room.height), room.height));
  return {
    x: Math.round(clamp(frame.x, FRAME_GAP, view.width - FRAME_GAP - width)),
    y: Math.round(clamp(frame.y, FRAME_GAP, view.height - FRAME_GAP - height)),
    width, height,
  };
}

// `start` moved by (dx, dy).
export const moveFrame = (start, dx, dy, view) => fitFrame({...start, x: start.x + dx, y: start.y + dy}, view);

// `start` with the edges named in `edge` ("n", "se", "w", …) pulled by (dx, dy); the opposite
// edges stay where they are.
export function resizeFrame(start, edge, dx, dy, view) {
  let {x, y, width, height} = start;
  const right = x + width;
  const bottom = y + height;
  if (edge.includes("e")) width = clamp(start.width + dx, FRAME_MIN.width, view.width - FRAME_GAP - x);
  if (edge.includes("w")) {
    x = clamp(start.x + dx, FRAME_GAP, right - FRAME_MIN.width);
    width = right - x;
  }
  if (edge.includes("s")) height = clamp(start.height + dy, FRAME_MIN.height, view.height - FRAME_GAP - y);
  if (edge.includes("n")) {
    y = clamp(start.y + dy, FRAME_GAP, bottom - FRAME_MIN.height);
    height = bottom - y;
  }
  return fitFrame({x, y, width, height}, view);
}

// A frame read back from storage, or null when it is not one.
export function readFrame(value) {
  if (!value || typeof value !== "object") return null;
  const {x, y, width, height} = value;
  return [x, y, width, height].every(finite) && width > 0 && height > 0 ? {x, y, width, height} : null;
}
