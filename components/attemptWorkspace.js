// What the attempt screen keeps besides the answers: the notes the browser holds for an attempt
// (memos, highlighter marks, pen ink on passages, questions and PDF pages), the flagged
// questions and the current question. 임시저장 copies them to the account, so the attempt goes
// on from another browser.
//
// Each browser remembers which saved copy it last had. Opening an attempt replaces its notes
// with the account's copy only when that copy was saved somewhere else since; otherwise this
// browser's notes are as new or newer, and go up with the next save.

// Kept in step with notePrefixes() in lib/exams.js.
export function notePrefixes(attemptId) {
  return [`qb:exam-memo:${attemptId}:`, `qb:exam-passage:${attemptId}:`, `qbank-pdf-notes-v1:${encodeURIComponent(attemptId)}:`];
}

export const flagsKey = attemptId => `qb:attempt-flags:${attemptId}`;
const syncedKey = attemptId => `qb:attempt-synced:${attemptId}`;

function noteKeys(storage, attemptId) {
  const prefixes = notePrefixes(attemptId);
  const keys = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key && prefixes.some(prefix => key.length > prefix.length && key.startsWith(prefix))) keys.push(key);
  }
  return keys.sort();
}

export function collectNotes(storage, attemptId) {
  return Object.fromEntries(noteKeys(storage, attemptId).map(key => [key, storage.getItem(key)]).filter(([, value]) => value !== null));
}

export function clearNotes(storage, attemptId) {
  for (const key of noteKeys(storage, attemptId)) storage.removeItem(key);
}

// One text for a saved state whatever order its notes came in, to tell whether it changed.
export function workspaceText({notes, flags, position}) {
  const sorted = Object.keys(notes ?? {}).sort().map(key => [key, notes[key]]);
  return JSON.stringify([sorted, flags ?? [], position ?? 0]);
}

export function markSynced(storage, attemptId, savedAt) {
  storage.setItem(syncedKey(attemptId), savedAt);
}

// Brings back the account's copy when this browser has not had it yet. Returns whether it did.
export function restoreWorkspace(storage, attemptId, workspace) {
  if (!workspace?.savedAt || storage.getItem(syncedKey(attemptId)) === workspace.savedAt) return false;
  clearNotes(storage, attemptId);
  const prefixes = notePrefixes(attemptId);
  for (const [key, value] of Object.entries(workspace.notes ?? {})) {
    if (typeof value === "string" && prefixes.some(prefix => key.startsWith(prefix))) storage.setItem(key, value);
  }
  markSynced(storage, attemptId, workspace.savedAt);
  return true;
}
