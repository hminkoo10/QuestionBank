// Writing on a tablet. With a stylus (Apple Pencil, S Pen) the pen writes and a finger scrolls,
// so a resting palm or a finger moving the page leaves no marks. The first stroke with a stylus
// switches this on; a student can switch it either way from the note tools. The choice is kept
// in this browser.

import {reducedMotion} from "./motion.js";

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

export function stylusErases(event) {
  return event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
}

// The box a pan moves: the nearest ancestor that scrolls, or the page.
export function scrollBox(element) {
  for (let node = element?.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY + style.overflowX) && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) return node;
  }
  return null;
}

export function scrollBoxBy(box, dx, dy, {chainVertical = false} = {}) {
  if (!box) {
    window.scrollBy(dx, dy);
    return;
  }
  const before = chainVertical ? box.scrollTop : 0;
  box.scrollBy(dx, dy);
  if (!chainVertical || !dy) return;
  // Ink captures touch input, so pass any movement beyond the pane to the page.
  const limit = Math.max(0, box.scrollHeight - box.clientHeight);
  const edge = dy > 0 ? limit : 0;
  if (Math.abs(box.scrollTop - edge) > 1) return;
  const intended = Math.min(limit, Math.max(0, before)) + dy;
  const leftover = dy > 0 ? Math.max(0, intended - limit) : Math.min(0, intended);
  if (leftover) window.scrollBy(0, leftover);
}

// The note layers route finger drags themselves so the stylus can still write. Keep fractional
// movement between events and carry a quick release into a short, decaying scroll.
let inkGlide = null;
const glideInputs = ['pointerdown', 'wheel', 'keydown', 'blur', 'resize', 'qb-motion-change'];
export function stopInkGlide(owner) {
  if (inkGlide && inkGlide.owner === owner) inkGlide.stop();
}

export function startInkPan(event, point, fingers, options) {
  event.preventDefault();
  try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
  const at = performance.now();
  return {...point, fingers, box: scrollBox(event.currentTarget), options, at, vx: 0, vy: 0, carryX: 0, carryY: 0,
    start: {...point, at, travel: 0}};
}

function applyPan(pan, dx, dy) {
  const totalX = pan.carryX + dx;
  const totalY = pan.carryY + dy;
  const pixelsX = Math.trunc(totalX);
  const pixelsY = Math.trunc(totalY);
  pan.carryX = totalX - pixelsX;
  pan.carryY = totalY - pixelsY;
  if (pixelsX || pixelsY) scrollBoxBy(pan.box, pixelsX, pixelsY, pan.options);
}

export function moveInkPan(pan, point, event) {
  event.preventDefault();
  const now = performance.now();
  const dx = pan.x - point.x;
  const dy = pan.y - point.y;
  const elapsed = Math.max(8, now - pan.at);
  pan.vx = .25 * pan.vx + .75 * dx / elapsed;
  pan.vy = .25 * pan.vy + .75 * dy / elapsed;
  pan.start.travel = Math.max(pan.start.travel, Math.hypot(point.x - pan.start.x, point.y - pan.start.y));
  Object.assign(pan, point, {at: now});
  applyPan(pan, dx, dy);
}

export function glideInkPan(owner, pan) {
  let at = performance.now();
  const speed = Math.hypot(pan.vx, pan.vy);
  if (pan.start.travel < TAP.px || at - pan.at > 85 || speed < .24 || reducedMotion()) return;
  inkGlide?.stop();
  const limit = Math.min(1, 2.1 / speed);
  let vx = pan.vx * limit;
  let vy = pan.vy * limit;
  let frame;
  function stop() {
    window.cancelAnimationFrame(frame);
    for (const type of glideInputs) window.removeEventListener(type, stop, true);
    inkGlide = null;
  }
  function tick(now) {
    if (reducedMotion()) {
      stop();
      return;
    }
    // Ignore unusually long frame gaps, such as returning to a backgrounded page.
    const dt = Math.min(32, Math.max(0, now - at));
    at = now;
    const friction = 105;
    const decay = Math.exp(-dt / friction);
    const distance = friction * (1 - decay);
    applyPan(pan, vx * distance, vy * distance);
    vx *= decay;
    vy *= decay;
    if (Math.hypot(vx, vy) >= .075) frame = window.requestAnimationFrame(tick);
    else stop();
  }
  inkGlide = {owner, stop};
  for (const type of glideInputs) window.addEventListener(type, stop, {capture: true, passive: true});
  frame = window.requestAnimationFrame(tick);
}

// What a tap still reaches while a drawing tool is on: answers, buttons, links and fields.
const controls = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="radio"], [role="checkbox"], [contenteditable="true"]';
export const controlAt = target => target?.closest?.(controls) ?? null;

// A tap is short and stays put; anything longer is a stroke.
export const TAP = {ms: 350, px: 8};
export const isTap = (start, event) => performance.now() - start.at < TAP.ms && Math.hypot(event.clientX - start.x, event.clientY - start.y) < TAP.px && start.travel < TAP.px;

let penAt = -Infinity;

// Called on every pointer that comes down on a note surface, so a stylus is known before its touch.
export function notePen(event) {
  if (event.pointerType === "pen") penAt = performance.now();
}

// A stylus put down where only the select (or move) tool is on writes at once, unless it touched an
// answer or a button, which it presses as before.
export function stylusStarts(event) {
  return event.pointerType === "pen" && event.button === 0 && event.isPrimary && (event.nativeEvent ?? event).isTrusted && !controlAt(event.target);
}

// iPadOS and Android scroll the page, select text or open a menu when a stylus drags over it. Note
// surfaces stop that (a non-passive touchstart listener) so the stylus writes; taps on answers and
// buttons still go through, and fingers scroll as before.
export function holdStylus(event) {
  const recentPen = performance.now() - penAt < 300;
  const stylus = [...event.changedTouches].some(touch => touch.touchType === "stylus" || (touch.touchType !== "direct" && recentPen));
  if (stylus && event.cancelable && !controlAt(event.target)) event.preventDefault();
}

// Starts the stroke of a stylus that came down before `layer` took the pointer: the same pointer,
// sent to the layer, which captures it.
export function startOn(layer, event) {
  layer.dispatchEvent(new PointerEvent("pointerdown", {
    bubbles: true, cancelable: true, composed: true, pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary,
    clientX: event.clientX, clientY: event.clientY, screenX: event.screenX, screenY: event.screenY,
    button: event.button, buttons: event.buttons || 1, pressure: event.pressure, tiltX: event.tiltX, tiltY: event.tiltY,
  }));
}

// A tap while a drawing tool is on goes to the answer, button or field under it (within the layer's
// surface), so a student can pick ③ without switching tools. Returns whether something took it.
export function tapThrough(layer, x, y) {
  const shown = layer.style.pointerEvents;
  layer.style.pointerEvents = "none";
  const target = document.elementFromPoint(x, y);
  layer.style.pointerEvents = shown;
  const control = controlAt(target);
  if (!control || !layer.parentElement?.contains(control)) return false;
  if (control.matches('textarea, select, [contenteditable="true"], input:not([type="radio"], [type="checkbox"], [type="button"], [type="submit"], [type="reset"])')) control.focus();
  else control.click();
  return true;
}
