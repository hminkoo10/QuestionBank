// Exam kinds shared by the server and the browser (no Node imports).
// "exam" (시험) keeps the teacher's attempt limit and release setting.
// "practice" (모의시험) can be retaken freely and shows results right after each submission;
// a generous per-student cap still keeps one exam from filling the database.
export const EXAM_MODES = ["exam", "practice"];
export const PRACTICE_ATTEMPT_LIMIT = 100;

export function isPractice(settings) {
  return settings?.mode === "practice";
}

export function attemptLimit(settings) {
  return isPractice(settings) ? PRACTICE_ATTEMPT_LIMIT : settings?.maxAttempts ?? 1;
}
