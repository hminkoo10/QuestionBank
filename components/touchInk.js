// Writing on a tablet. With a stylus (Apple Pencil, S Pen) the pen writes and a finger scrolls,
// so a resting palm or a finger moving the page leaves no marks. The first stroke with a stylus
// switches this on; a student can switch it either way from the note tools. The choice is kept
// in this browser.

const storageKey = "qb:finger-ink";
const listeners = new Set();
let fingerWrites = null;

function read() {
  if (fingerWrites !== null) return fingerWrites;
  try {
    const saved = window.localStorage.getItem(storageKey);
    fingerWrites = saved === null ? true : saved === "1";
  } catch {
    fingerWrites = true;
  }
  return fingerWrites;
}

// Whether one finger writes (true) or scrolls (false).
export function fingerInk() {
  return typeof window === "undefined" ? true : read();
}

export function setFingerInk(value) {
  if (read() === value) return;
  fingerWrites = value;
  try { window.localStorage.setItem(storageKey, value ? "1" : "0"); } catch {}
  for (const listener of listeners) listener();
}

export function subscribeFingerInk(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// A stylus touching a note layer: from now on fingers scroll.
export function noteStylus(event) {
  if (event.pointerType === "pen" && read()) setFingerInk(false);
}

// Whether this pointer should move the page instead of writing.
export function fingerScrolls(event) {
  return event.pointerType === "touch" && !fingerInk();
}

// The box a pan moves: the nearest ancestor that scrolls, or the page.
export function scrollBox(element) {
  for (let node = element?.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY + style.overflowX) && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) return node;
  }
  return null;
}

export function scrollBoxBy(box, dx, dy) {
  if (box) box.scrollBy(dx, dy);
  else window.scrollBy(dx, dy);
}
