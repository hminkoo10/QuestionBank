// Exam kinds shared by the server and the browser (no Node imports).
// "exam" (시험) keeps the teacher's attempt limit and release setting.
// "practice" (모의시험) can be retaken freely and shows results right after each submission;
// a generous per-student cap still keeps one exam from filling the database.
export const EXAM_MODES = ["exam", "practice"];
export const PRACTICE_ATTEMPT_LIMIT = 100;

// How a written exam's question paper prints (PDF 양식): "mock" a school 모의고사 laid out like a
// CSAT paper, "school" a 정기시험 paper under a header with the subject code and approval boxes on
// every page, "csat" the CSAT's own masthead with name and examinee number boxes.
export const PAPER_STYLES = ["mock", "school", "csat"];
// The 정기시험 paper's approval boxes unless the teacher names others (or none).
export const DEFAULT_APPROVALS = ["담당", "부장", "교감", "교장"];

export function isPractice(settings) {
  return settings?.mode === "practice";
}

export function isPdfOnlyExam(exam) {
  return exam?.format === "pdf" && (exam.questionCount ?? exam.questions?.length) === 0;
}

export function attemptLimit(settings) {
  return isPractice(settings) ? PRACTICE_ATTEMPT_LIMIT : settings?.maxAttempts ?? 1;
}

// 한 문제씩 풀기 (each question graded as soon as the student moves on) is for practice exams,
// whose results are shown at once anyway. Teachers may turn it off for an exam.
export function allowsOneByOne(settings) {
  return isPractice(settings) && settings?.oneByOne !== false;
}
