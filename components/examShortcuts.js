// Keyboard shortcuts on the exam attempt screen and in the PDF viewer.

const textInputs = new Set(["text", "search", "email", "url", "tel", "password", "number", "date", "datetime-local", "month", "time", "week"]);

// Fields where keys type text. Radios, checkboxes and buttons are not, so shortcuts still work there.
export function isTypingTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  if (target.isContentEditable || target.closest("textarea, select, [contenteditable]:not([contenteditable='false'])")) return true;
  const input = target.closest("input");
  return Boolean(input) && textInputs.has(String(input.type || "text").toLowerCase());
}

// The letter a key stands for; falls back to the physical key so a Korean keyboard layout still works.
function letter(event) {
  if (/^[a-z]$/i.test(event.key ?? "")) return event.key.toLowerCase();
  return /^Key[A-Z]$/.test(event.code ?? "") ? event.code.slice(3).toLowerCase() : "";
}

// Maps a keydown to an action, or null. Ctrl/⌘ only goes with save, undo and redo, and Alt with
// nothing, so browser and app shortcuts such as Alt+← keep working.
export function attemptShortcut(event) {
  if (event.altKey) return null;
  const key = letter(event);
  if (event.ctrlKey || event.metaKey) {
    if (key === "s" && !event.shiftKey) return {type: "save"};
    if (key === "z") return {type: event.shiftKey ? "redo" : "undo"};
    if (key === "y" && !event.shiftKey) return {type: "redo"};
    return null;
  }
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    // Shift+arrow extends a text selection.
    return event.shiftKey ? null : {type: "move", step: event.key === "ArrowLeft" ? -1 : 1};
  }
  if (/^[1-9]$/.test(event.key ?? "")) return {type: "choice", index: Number(event.key) - 1};
  if (event.key === "Escape") return {type: "tool", tool: "select"};
  if (event.shiftKey) return null;
  switch (key) {
    case "f": return {type: "flag"};
    case "h": return {type: "highlight"};
    case "p": return {type: "tool", tool: "pen", toggle: true};
    case "e": return {type: "tool", tool: "erase", toggle: true};
    case "v": return {type: "tool", tool: "select"};
    default: return null;
  }
}
