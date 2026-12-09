import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { requireClass, requireUser, runsClass } from "./accounts.js";
import { answerQuestion, clearHistory, examHistory } from "./ai-assistant.js";
import { essaysToGrade, gradeEssays, gradingSettings } from "./ai-grading.js";
import { HttpError, json, query, readJson, transaction } from "./db.js";
import { buildLayout, canSeeResults, gradeObjective, normalizeExam, presentContent, resultsAreReleased, sanitizeAnswers } from "./exam-domain.js";
import { PRACTICE_ATTEMPT_LIMIT, allowsOneByOne, attemptLimit, isPdfOnlyExam, isPractice } from "./exam-modes.js";
import { codeQuestionsToGrade, gradeCode } from "./exam-code.js";
import { examPdf } from "./exam-pdf.js";
import { listOrder, saveOrder } from "./list-order.js";
import { rateLimitStorage } from "./storage-quota.js";
import {
  documentTypes, duplicateExamDocuments, insertExamDocument, pdfDownload, readExamDocument, readExamUpload, removeUnusedExamDocuments,
} from "./exam-documents.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxExamBytes = 12 * 1024 * 1024;
const maxAnswerBytes = 2 * 1024 * 1024;

function invalidPath() {
  return new HttpError(404, "시험 또는 응시 기록을 찾을 수 없습니다.");
}

function validId(value) {
  if (!uuidPattern.test(value ?? "")) throw invalidPath();
  return value;
}

function ensureTeacher(isTeacher) {
  if (!isTeacher) throw new HttpError(403, "이 클래스의 선생님만 이용할 수 있습니다.");
}

// Equal as stored JSON: keys in any order, an undefined field the same as a missing one.
function sameJson(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left).filter((key) => left[key] !== undefined);
  return keys.length === Object.keys(right).filter((key) => right[key] !== undefined).length
    && keys.every((key) => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
}

// Whether the draft holds saved changes students do not see: it would publish as something other than
// the version they take (a draft that cannot be published yet differs too).
function hasUnpublishedChanges(draft, published) {
  try {
    return !sameJson(normalizeExam(draft, true, { documents: draft.documents }), published);
  } catch {
    return true;
  }
}

function examDocuments(content, access) {
  return Object.fromEntries(access.filter((type) => content.documents?.[type]).map((type) => [type, content.documents[type]]));
}

// PDF-only exams have no submission step. The opening time applies to the whole paper, and
// the release policy controls the answer and explanation files from then on.
function pdfOnlyDocumentAccess(exam, now = Date.now()) {
  const content = exam.published_content;
  if (content.settings.opensAt && Date.parse(content.settings.opensAt) > now) return [];
  return resultsAreReleased(exam, content, now) ? documentTypes : ["question"];
}

// `draft`: content is the teacher's working copy. A published exam then says whether that copy has
// saved changes waiting to be published, so nobody takes an edit for what students see.
function serializeExam(exam, content, { layout, includeKeys, includeTests = includeKeys, summary, draft, documentAccess = includeKeys ? documentTypes : [] } = {}) {
  const published = Boolean(exam.published_at);
  const base = {
    id: exam.id, classId: exam.class_id, title: content.title, subject: content.subject, subjectLabel: content.subjectLabel,
    format: content.format ?? "authored", description: content.description,
    status: published ? "published" : "draft",
    ...(draft && published && exam.published_content ? {
      unpublishedChanges: content !== exam.published_content && hasUnpublishedChanges(content, exam.published_content),
      publishedPdfOnly: isPdfOnlyExam(exam.published_content),
    } : {}),
    settings: content.settings, questionCount: content.questions.length, publishedAt: exam.published_at, releasedAt: exam.released_at,
    // 게시한 선생님, and for the teachers the one who made it; null once that account is gone.
    publishedBy: published ? exam.publisher_name ?? null : null,
    ...(draft ? { authorName: exam.author_name ?? null } : {}),
    createdAt: exam.created_at, updatedAt: exam.updated_at,
  };
  if (summary) return base;
  const documents = content.format === "pdf" ? examDocuments(content, documentAccess) : undefined;
  // The PDF 양식 is the teachers' to edit; it only shapes the exported paper.
  return { ...base, ...presentContent(content, layout, includeKeys, includeTests), ...(documents ? { documents } : {}), ...(draft && content.paper ? { paper: content.paper } : {}) };
}

function serializeAttempt(exam, attempt, isTeacher) {
  const visible = isTeacher || canSeeResults({ released_at: attempt.version_released_at }, attempt.content, attempt);
  const points = Math.round(100 * attempt.content.questions.reduce((sum, question) => sum + question.points, 0)) / 100;
  const score = Math.round(100 * Object.values(attempt.grades).reduce((sum, grade) => sum + grade.score, 0)) / 100;
  const pendingCode = pendingCodeQuestions(attempt).length > 0;
  return {
    id: attempt.id, examId: attempt.exam_id, version: attempt.exam_version, status: attempt.status,
    startedAt: attempt.started_at, expiresAt: attempt.expires_at, submittedAt: attempt.submitted_at, serverNow: new Date(),
    answers: attempt.answers, grades: visible ? attempt.grades : {}, score: visible && attempt.status !== "active" && !pendingCode ? score : null,
    maxScore: points, resultsVisible: visible && attempt.status !== "active", ...(isTeacher ? { studentName: attempt.student_name, studentId: attempt.user_id } : {}),
    ...(attempt.one_by_one ? { oneByOne: true, checked: validChecks(attempt) } : {}),
    ...(aiGradingNow.has(attempt.id) ? { aiGrading: true } : {}),
    ...(pendingCode ? { codeGrading: true } : {}),
  };
}

function attemptPayload(exam, attempt, isTeacher) {
  const view = serializeAttempt(exam, attempt, isTeacher);
  const includeKeys = view.resultsVisible || isTeacher;
  const shown = serializeExam(exam, attempt.content, {
    layout: attempt.layout, includeKeys, includeTests: isTeacher,
    documentAccess: includeKeys ? documentTypes : (view.status === "active" ? ["question"] : []),
  });
  // 한 문제씩 풀기: each checked question already shows its key and explanation.
  const checked = Object.keys(view.checked ?? {});
  if (!includeKeys && checked.length) {
    const keyed = new Map(presentContent(attempt.content, attempt.layout, true, false).questions.map((question) => [question.id, question]));
    shown.questions = shown.questions.map((question) => checked.includes(question.id) ? keyed.get(question.id) : question);
  }
  return { attempt: view, exam: shown };
}

// Older attempts may have recorded an empty check when the code worker was unavailable.
function validChecks(attempt) {
  const checked = attempt.checked ?? {};
  const missing = attempt.content.questions.filter(({ id, type, testCases }) => (
    type === "code" && testCases?.length && Object.hasOwn(checked, id) && !Number.isFinite(checked[id]?.score)
  ));
  if (!missing.length) return checked;
  const valid = { ...checked };
  for (const question of missing) delete valid[question.id];
  return valid;
}

// A checked question's answer stays as it was checked.
function keepChecked(answers, attempt) {
  const kept = { ...answers };
  for (const id of Object.keys(validChecks(attempt))) {
    if (Object.hasOwn(attempt.answers, id)) kept[id] = attempt.answers[id];
    else delete kept[id];
  }
  return kept;
}

// --- What the attempt screen keeps besides the answers ---------------------------------------
// Notes (memos, highlighter marks, pen ink on passages, questions and PDF pages) live in the
// browser under keys named after the attempt; 임시저장 copies them, with the flagged questions
// and the current question, to the account. Submissions can include the final copy for review.

const maxNotesBytes = 3 * 1024 * 1024;
const noteKeyLimit = 2000;

async function readSubmission(request) {
  const answerOptions = await readJson(request, { maxBytes: maxAnswerBytes + maxNotesBytes + 16, optional: true });
  const workspace = answerOptions?.workspace;
  if (workspace === undefined) {
    if (Number(request.headers.get("content-length")) > maxAnswerBytes || Buffer.byteLength(JSON.stringify(answerOptions)) > maxAnswerBytes) {
      throw new HttpError(413, "요청이 너무 큽니다.");
    }
  } else {
    const { workspace: notes, ...options } = answerOptions;
    if (Buffer.byteLength(JSON.stringify(options)) > maxAnswerBytes || Buffer.byteLength(JSON.stringify(notes)) > maxNotesBytes) {
      throw new HttpError(413, "요청이 너무 큽니다.");
    }
  }
  return answerOptions;
}

export function notePrefixes(attemptId) {
  return [`qb:exam-memo:${attemptId}:`, `qb:exam-passage:${attemptId}:`, `qbank-pdf-notes-v1:${encodeURIComponent(attemptId)}:`];
}

const cleanText = (value) => typeof value === "string" && value.isWellFormed() && !value.includes("\u0000");

export function parseWorkspace(input, attempt) {
  const entries = input?.notes && typeof input.notes === "object" && !Array.isArray(input.notes) ? Object.entries(input.notes) : null;
  if (!entries || entries.length > noteKeyLimit) throw new HttpError(400, "필기 내용을 확인해 주세요.");
  const prefixes = notePrefixes(attempt.id);
  const notes = {};
  for (const [key, value] of entries) {
    if (key.length > 300 || !cleanText(key) || !cleanText(value) || !prefixes.some((prefix) => key.length > prefix.length && key.startsWith(prefix))) {
      throw new HttpError(400, "필기 내용을 확인해 주세요.");
    }
    notes[key] = value;
  }
  const ids = new Set(attempt.content.questions.map((question) => question.id));
  const flags = Array.isArray(input.flags) ? [...new Set(input.flags.filter((id) => typeof id === "string" && ids.has(id)))] : [];
  const position = Number.isInteger(input.position) && input.position >= 0 && input.position < ids.size ? input.position : 0;
  return { notes, flags, position };
}

async function readWorkspace(db, attemptId) {
  const { rows: [row] } = await db.query("SELECT notes, flags, position, updated_at FROM exam_attempt_notes WHERE attempt_id = $1", [attemptId]);
  return row ? { notes: row.notes, flags: row.flags, position: row.position, savedAt: row.updated_at.toISOString() } : null;
}

// The learner gets their own notes back; a teacher reviewing a handed-in attempt in the app
// sees them too, read-only, to grade with the student's working in view (MCP reads leave them out).
async function attemptWithWorkspace(db, exam, attempt, isTeacher, viewerId) {
  const payload = attemptPayload(exam, attempt, isTeacher);
  const grading = isTeacher && viewerId && attempt.user_id !== viewerId && attempt.status !== "active";
  if (attempt.user_id === viewerId || grading) payload.attempt.workspace = await readWorkspace(db, attempt.id);
  return payload;
}

async function writeWorkspace(db, attemptId, { notes, flags, position }) {
  const { rows: [row] } = await db.query(`
    INSERT INTO exam_attempt_notes (attempt_id, notes, flags, position, updated_at) VALUES ($1, $2, $3, $4, clock_timestamp())
    ON CONFLICT (attempt_id) DO UPDATE SET notes = EXCLUDED.notes, flags = EXCLUDED.flags, position = EXCLUDED.position, updated_at = clock_timestamp()
    RETURNING updated_at
  `, [attemptId, JSON.stringify(notes), JSON.stringify(flags), position]);
  return row.updated_at.toISOString();
}

async function saveCheck(client, exam, attempt, questionId, grade, answers, aiGradingDeferred = false) {
  const checked = { ...validChecks(attempt), [questionId]: grade };
  await client.query("UPDATE exam_attempts SET answers = $2, checked = $3 WHERE id = $1", [attempt.id, JSON.stringify(answers), JSON.stringify(checked)]);
  return json({
    ...attemptPayload(exam, { ...attempt, answers, checked }, false),
    ...(aiGradingDeferred ? { aiGradingDeferred: true } : {}),
  });
}

function accessibleExam(exam, student) {
  if (!exam || (student && exam.current_version == null)) throw invalidPath();
  return exam;
}

// Who made an exam and who published it, by name, for serializeExam.
const examPeople = `(SELECT name FROM users WHERE id = e.author_id) AS author_name,
  (SELECT name FROM users WHERE id = e.published_by) AS publisher_name`;

async function readExam(db, classId, examId, { lock, student = false } = {}) {
  const locked = lock === "update" ? "FOR UPDATE OF e" : lock === "share" ? "FOR SHARE OF e" : "";
  const { rows: [exam] } = await db.query(`
    SELECT e.*, v.content AS published_content, ${examPeople}
    FROM exams e
    LEFT JOIN exam_versions v ON v.exam_id = e.id AND v.version = e.current_version
    WHERE e.class_id = $1 AND e.id = $2 ${locked}
  `, [classId, examId]);
  return accessibleExam(exam, student);
}

// What a printed question paper says at its foot: who wrote the exam, when it was first published
// (초판) and when the printed edition was (발행, 제 N판). `version` null is a draft with changes not
// yet published: it prints as the next edition, dated when it was last saved.
async function paperEdition(db, exam, version) {
  const { rows: [row] } = await db.query(`
    SELECT MIN(created_at) AS first, MAX(version) AS latest, MAX(created_at) FILTER (WHERE version = $2) AS issued
    FROM exam_versions WHERE exam_id = $1
  `, [exam.id, version ?? 0]);
  const issued = version != null && row.issued ? row.issued : exam.updated_at;
  return { author: exam.author_name ?? null, first: row.first ?? issued, issued, version: version ?? (row.latest ?? 0) + 1 };
}

// Attempt transactions take a shared exam lock before locking attempts. This permits simultaneous
// student work but makes it finish before unpublish/delete, or see the new visibility afterwards.
async function examPublication(db, classId, examId, { lock = false, student = false, version } = {}) {
  const { rows: [exam] } = await db.query(
    `SELECT current_version FROM exams WHERE class_id = $1 AND id = $2 ${lock ? "FOR SHARE" : ""}`, [classId, examId],
  );
  const current = accessibleExam(exam, student).current_version;
  if (version !== undefined && current !== version) throw invalidPath();
  return current != null;
}

const attemptSelect = `
  SELECT a.*, v.content, v.released_at AS version_released_at, u.name AS student_name
  FROM exam_attempts a
  JOIN exam_versions v ON v.exam_id = a.exam_id AND v.version = a.exam_version
  JOIN users u ON u.id = a.user_id
`;

async function findAttempt(db, examId, attemptId, lock = false) {
  const { rows: [attempt] } = await db.query(`${attemptSelect} WHERE a.exam_id = $1 AND a.id = $2 ${lock ? "FOR UPDATE OF a" : ""}`, [examId, attemptId]);
  if (attempt?.one_by_one) attempt.checked = validChecks(attempt);
  return attempt;
}

async function readAttempt(db, examId, attemptId, lock = false) {
  const attempt = await findAttempt(db, examId, attemptId, lock);
  if (!attempt) throw invalidPath();
  return attempt;
}

const gradingStatus = (content, grades) => Object.keys(grades).length === content.questions.length ? "graded" : "submitted";

async function finishAttempt(db, attempt, answers, now) {
  const grades = gradeObjective(attempt.content, attempt.layout, answers);
  for (const question of attempt.content.questions) {
    const checkedGrade = attempt.checked?.[question.id];
    const automaticallyChecked = (question.type === "code" && question.testCases?.length) ||
      (question.type === "essay" && checkedGrade?.ai === true);
    if (automaticallyChecked && Number.isFinite(checkedGrade?.score) && answers[question.id] === attempt.answers[question.id]) {
      grades[question.id] = checkedGrade;
    }
  }
  const status = gradingStatus(attempt.content, grades);
  const submittedAt = attempt.expires_at && +attempt.expires_at <= now ? attempt.expires_at : new Date(now);
  await db.query("UPDATE exam_attempts SET answers = $2, grades = $3, status = $4, submitted_at = $5 WHERE id = $1", [
    attempt.id, JSON.stringify(answers), JSON.stringify(grades), status, submittedAt,
  ]);
  const finished = { ...attempt, answers, grades, status, submitted_at: submittedAt };
  scheduleCodeGrading(finished);
  const essays = attempt.content.settings?.aiGrading ? essaysToGrade(finished) : [];
  if (essays.length && await gradingSettings()) scheduleAiGrading(finished, essays);
  return finished;
}

// --- AI grading of essays ---------------------------------------------------------------------
// Exams with AI grading on have their essays graded by the AI once submitted, in the background
// so the student sees the rest of the results at once. The attempt reads as being graded until
// then; a teacher's grade given meanwhile is kept.

const aiGradingNow = new Set();

function scheduleAiGrading(attempt, essays) {
  const { id: attemptId, exam_id: examId, answers } = attempt;
  if (aiGradingNow.has(attemptId)) return;
  aiGradingNow.add(attemptId);
  // A submission (including expiry) can race with checking the same essay. The two paths
  // can share that result as long as the submitted answer is the one the provider graded.
  const checking = new Map();
  for (const question of essays) {
    const current = essayChecks.get(essayCheckKey(attempt, question));
    if (current?.answer === answers[question.id]) checking.set(question.id, current);
  }
  setTimeout(() => runAiGrading(examId, attemptId, checking)
    .catch((error) => console.error("QuestionBank AI grading failed", error?.name ?? error))
    .finally(() => aiGradingNow.delete(attemptId)), 0);
}

const essayChecks = new Map();
const essayCheckLimit = 64;
const essayCheckDeadline = 75_000;
const essayCheckKey = (attempt, question) => `${attempt.id}:${question.id}`;

function checksEssayWithAi(attempt, question, answers) {
  return question.type === "essay" && attempt.content.settings?.aiGrading === true &&
    typeof answers[question.id] === "string" && Boolean(answers[question.id].trim());
}

function beginEssayCheck(attempt, question, requestSignal, about) {
  const key = essayCheckKey(attempt, question);
  const answer = attempt.answers[question.id];
  const current = essayChecks.get(key);
  if (current?.answer === answer) return { result: current.result };
  if (current) throw new HttpError(409, "이 문항을 채점하고 있어요. 잠시 후 다시 시도해 주세요.");
  if (essayChecks.size >= essayCheckLimit) return { result: Promise.resolve(null) };

  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(essayCheckDeadline)]);
  const result = (async () => {
    const settings = await gradingSettings();
    if (!settings || signal.aborted) return null;
    const grade = (await gradeEssays(settings, attempt, [question], signal, about))[question.id];
    return grade?.ai === true && Number.isFinite(grade.score) ? grade : null;
  })().catch((error) => {
    console.error("QuestionBank essay check failed", error?.name ?? error);
    return null;
  });
  essayChecks.set(key, { answer, result });
  return { result, release: () => essayChecks.delete(key) };
}

async function runAiGrading(examId, attemptId, inFlight) {
  const settings = await gradingSettings();
  if (!settings) return;
  // Waits for the submission to be saved: the attempt stays locked until then.
  const attempt = await transaction((client) => findAttempt(client, examId, attemptId, true));
  if (!attempt || attempt.status === "active") return;
  const questions = essaysToGrade(attempt);
  if (!questions.length) return;
  const { rows: [exam] } = await query("SELECT class_id FROM exams WHERE id = $1", [examId]);
  const about = { userId: null, classId: exam?.class_id ?? null };
  const checking = new Map();
  const fresh = questions.filter((question) => {
    const current = inFlight.get(question.id) ?? essayChecks.get(essayCheckKey(attempt, question));
    if (!current || current.answer !== attempt.answers[question.id]) return true;
    checking.set(question, current.result);
    return false;
  });
  const [results, checked] = await Promise.all([
    gradeEssays(settings, attempt, fresh, undefined, about),
    Promise.all([...checking].map(async ([question, result]) => [question, await result])),
  ]);
  const retry = [];
  for (const [question, grade] of checked) {
    if (grade) results[question.id] = grade;
    else retry.push(question);
  }
  if (retry.length) Object.assign(results, await gradeEssays(settings, attempt, retry, undefined, about));
  await transaction(async (client) => {
    const latest = await findAttempt(client, examId, attemptId, true);
    if (!latest) return;
    const grades = { ...latest.grades };
    for (const [id, grade] of Object.entries(results)) {
      if (!grade.error && !grades[id] && latest.answers?.[id] === attempt.answers[id]) grades[id] = grade;
    }
    if (Object.keys(grades).length === Object.keys(latest.grades).length) return;
    await client.query("UPDATE exam_attempts SET grades = $2, status = $3 WHERE id = $1", [attemptId, JSON.stringify(grades), gradingStatus(latest.content, grades)]);
  });
}

const codeGradingNow = new Set();
const codeRetryAfter = new Map();
const codeRetryDelays = [0, 150, 600, 1800, 5000, 12000];

function pendingCodeQuestions(attempt) {
  return attempt.status === "submitted" ? codeQuestionsToGrade(attempt.content, attempt.answers, attempt.grades) : [];
}

function scheduleCodeGrading(attempt) {
  if (codeGradingNow.has(attempt.id) || (codeRetryAfter.get(attempt.id) ?? 0) > Date.now() || !pendingCodeQuestions(attempt).length) return;
  codeGradingNow.add(attempt.id);
  setTimeout(async () => {
    try {
      for (const retryDelay of codeRetryDelays) {
        if (retryDelay) await delay(retryDelay, undefined, { ref: false });
        if (!await runCodeGrading(attempt.exam_id, attempt.id)) {
          codeRetryAfter.delete(attempt.id);
          return;
        }
      }
    } catch (error) {
      if (error?.status === 404) return;
      console.error("QuestionBank code grading failed", error?.name ?? error);
    } finally {
      codeGradingNow.delete(attempt.id);
    }
    // A later results read can retry a transient failure or recover after a process restart.
    if (codeRetryAfter.size >= 256) codeRetryAfter.delete(codeRetryAfter.keys().next().value);
    codeRetryAfter.set(attempt.id, Date.now() + 15000);
  }, 0);
}

async function runCodeGrading(examId, attemptId) {
  // This short lock waits for a submission (or expiry) to commit. The worker starts after it releases.
  const attempt = await transaction((client) => findAttempt(client, examId, attemptId, true));
  if (!attempt) return false;
  const questions = pendingCodeQuestions(attempt);
  if (!questions.length) return false;
  const results = await gradeCode({ questions }, attempt.answers);

  return transaction(async (client) => {
    const latest = await findAttempt(client, examId, attemptId, true);
    if (latest?.status !== "submitted") return false;
    const grades = { ...latest.grades };
    let changed = false;
    for (const [id, grade] of Object.entries(results)) {
      if (!Number.isFinite(grades[id]?.score) && latest.answers[id] === attempt.answers[id]) {
        grades[id] = grade;
        changed = true;
      }
    }
    const status = gradingStatus(latest.content, grades);
    if (changed) {
      await client.query("UPDATE exam_attempts SET grades = $2, status = $3 WHERE id = $1", [attemptId, JSON.stringify(grades), status]);
    }
    return pendingCodeQuestions({ ...latest, grades, status }).length > 0;
  });
}

async function finishIfExpired(db, attempt, now) {
  if (attempt.status === "active" && attempt.expires_at && +attempt.expires_at <= now) {
    return await finishAttempt(db, attempt, attempt.answers, now);
  }
  return attempt;
}

function assertOpen(content, now) {
  if (content.settings.opensAt && Date.parse(content.settings.opensAt) > now) {
    throw new HttpError(409, "시험 시작 시간이 아직 되지 않았습니다.");
  }
  if (content.settings.closesAt && Date.parse(content.settings.closesAt) <= now) {
    throw new HttpError(409, "시험 응시 기간이 종료됐습니다.");
  }
}

// The class's teachers try their own exams whenever they like and as long as they like: the
// schedule, the attempt limit and the time limit are for students, so a teacher's attempt is untimed.
// `finishing` names the attempt in progress to hand in with any latest answers and notes when
// starting a new attempt in either mode. This happens only once the new attempt can start.
async function startAttempt(classId, examId, user, staff = false, oneByOne = false, { finishing = null, answers = null, workspace } = {}) {
  const result = await transaction(async (db) => {
    const exam = await readExam(db, classId, examId, { lock: "update" });
    const content = exam.published_content;
    if (!content) throw invalidPath();
    const pdfOnly = isPdfOnlyExam(content);
    const now = Date.now();
    const { rows } = await db.query(`${attemptSelect} WHERE a.exam_id = $1 AND a.user_id = $2 ORDER BY a.started_at DESC FOR UPDATE OF a`, [examId, user.id]);
    let finish = null;
    if (rows[0]) {
      const latest = pdfOnly ? rows[0] : await finishIfExpired(db, rows[0], now);
      if (latest.status === "active" && (!latest.expires_at || +latest.expires_at > now)) {
        if (finishing && latest.id === finishing) finish = latest;
        else if (!finishing) {
          const going = attemptPayload(exam, latest, false);
          going.attempt.newAttempts = await newAttemptsLeft(db, exam, user.id, staff, now);
          return going;
        }
      }
    }
    if (pdfOnly) throw new HttpError(409, "이 시험은 문제지 PDF로 풀어 주세요.");
    if (finishing && !finish) return new HttpError(409, "풀던 응시가 이미 제출되었어요. 시험 화면에서 다시 시작해 주세요.");
    if (oneByOne && !allowsOneByOne(content.settings)) {
      return new HttpError(400, isPractice(content.settings) ? "이 모의시험은 한 문제씩 풀기를 쓰지 않아요." : "한 문제씩 풀기는 모의시험에서만 할 수 있어요.");
    }
    if (!staff) {
      try {
        assertOpen(content, now);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        return error;
      }
      if (rows.length >= attemptLimit(content.settings)) {
        return new HttpError(409, finish ? "응시 가능 횟수를 모두 써서 새로 응시할 수 없어요. 지금 응시를 이어서 풀어 주세요."
          : isPractice(content.settings)
            ? `모의시험은 학생 한 명당 ${PRACTICE_ATTEMPT_LIMIT}회까지 응시할 수 있습니다.`
            : "응시 가능 횟수를 모두 사용했습니다.");
      }
    }
    // The attempt being left is handed in and graded like any submission.
    if (finish) {
      if (workspace !== undefined) await writeWorkspace(db, finish.id, parseWorkspace(workspace, finish));
      await finishAttempt(db, finish, answers ? keepChecked(sanitizeAnswers(answers, finish.content, finish.layout), finish) : finish.answers, now);
    }
    const closesAt = !staff && content.settings.closesAt ? Date.parse(content.settings.closesAt) : null;
    const duration = !staff && content.settings.durationMinutes;
    const limits = [duration ? now + (60000 * duration) : null, closesAt].filter(Number.isFinite);
    const expires = limits.length ? new Date(Math.min(...limits)) : null;
    const id = randomUUID();
    await db.query(`
      INSERT INTO exam_attempts (id, exam_id, exam_version, user_id, started_at, expires_at, status, layout, one_by_one)
      VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8)
    `, [id, examId, exam.current_version, user.id, new Date(now), expires, JSON.stringify(buildLayout(content)), oneByOne]);
    const started = attemptPayload(exam, await readAttempt(db, examId, id), false);
    started.attempt.newAttempts = await newAttemptsLeft(db, exam, user.id, staff, now);
    return started;
  });
  if (result instanceof HttpError) throw result;
  return result;
}

// How many more attempts the user could start after the one in progress (처음부터 다시 응시),
// or null with no limit: a class's teachers try their exams as often as they like.
async function newAttemptsLeft(db, exam, userId, staff, now = Date.now()) {
  const content = exam.published_content;
  if (isPdfOnlyExam(content)) return 0;
  if (staff) return null;
  if (!content) return 0;
  try {
    assertOpen(content, now);
  } catch (error) {
    if (error instanceof HttpError) return 0;
    throw error;
  }
  const { rows: [{ total }] } = await db.query("SELECT COUNT(*)::int AS total FROM exam_attempts WHERE exam_id = $1 AND user_id = $2", [exam.id, userId]);
  return Math.max(0, attemptLimit(content.settings) - total);
}

// One user's own attempts, or (without a user) every student's attempts for the results page.
// Attempts by the class's teachers are their own practice and stay out of the results.
async function listAttempts(exam, userId = null, student = false) {
  const version = student && isPdfOnlyExam(exam.published_content) ? exam.current_version : undefined;
  const attempts = await transaction(async (db) => {
    const published = await examPublication(db, exam.class_id, exam.id, { lock: true, student, version });
    const condition = userId ? " AND a.user_id = $2" : ` AND NOT ${runsClass("a.user_id", "$2")}`;
    const params = [exam.id, userId ?? exam.class_id];
    const { rows } = await db.query(`
      SELECT a.*, u.name AS student_name FROM exam_attempts a JOIN users u ON u.id = a.user_id
      WHERE a.exam_id = $1 ${condition} ORDER BY a.started_at DESC
    `, params);
    if (!rows.length) return [];
    const versionNumbers = [...new Set(rows.map((attempt) => attempt.exam_version))];
    const { rows: versions } = await db.query("SELECT version, content, released_at FROM exam_versions WHERE exam_id = $1 AND version = ANY($2)", [exam.id, versionNumbers]);
    const byVersion = new Map(versions.map((version) => [version.version, version]));
    const now = Date.now();
    const current = [];
    for (const attempt of rows) {
      if (published && attempt.status === "active" && attempt.expires_at && +attempt.expires_at <= now) {
        const locked = await findAttempt(db, exam.id, attempt.id, true);
        if (locked) current.push(await finishIfExpired(db, locked, now));
      } else {
        const version = byVersion.get(attempt.exam_version);
        if (version) current.push({ ...attempt, content: version.content, version_released_at: version.released_at });
      }
    }
    return current;
  });
  attempts.forEach(scheduleCodeGrading);
  return attempts;
}

function csvCell(value) {
  const cell = /^[\s]*[=+\-@]/.test(String(value ?? "")) ? "'" + value : String(value ?? "");
  return '"' + cell.replaceAll('"', '""') + '"';
}

function csvResponse(rows) {
  return new Response("\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="results.csv"', "Cache-Control": "no-store" },
  });
}

function getAnalytics(content, attempts) {
  const contentByVersion = new Map();
  for (const attempt of attempts) contentByVersion.set(attempt.exam_version, attempt.content);
  return content.questions.map((question) => {
    const signature = JSON.stringify(question);
    const comparable = new Set();
    for (const [version, previous] of contentByVersion.entries()) {
      const original = previous.questions.find((item) => item.id === question.id);
      if (original && JSON.stringify(original) === signature) comparable.add(version);
    }
    const results = attempts.filter((attempt) => comparable.has(attempt.exam_version) && attempt.status !== "active" && attempt.grades[question.id])
      .map((attempt) => attempt.grades[question.id].score);
    return {
      id: question.id, prompt: question.prompt, gradedCount: results.length, correctCount: results.filter((score) => score === question.points).length,
      averageScore: results.length ? Math.round(100 * results.reduce((sum, score) => sum + score, 0) / results.length) / 100 : null,
      maxScore: question.points,
    };
  });
}

// How many attempts students have made at an exam; teachers' own attempts are left out.
async function studentAttemptCount(db, exam) {
  const { rows: [row] } = await db.query(
    `SELECT count(*)::integer AS total FROM exam_attempts a WHERE a.exam_id = $1 AND NOT ${runsClass("a.user_id", "$2")}`,
    [exam.id, exam.class_id],
  );
  return row.total;
}

async function writeDraft(client, examId, content) {
  const { rows: [exam] } = await client.query("UPDATE exams SET draft = $2, updated_at = now() WHERE id = $1 RETURNING *", [examId, JSON.stringify(content)]);
  return exam;
}

const db = { query };

// Per-exam progress for the class exam list: student submission counts for teachers,
// and the viewer's latest attempt (with the score only once it is visible) for students.
// Practice exams also report every finished attempt to teachers and the student's best score.
async function listProgress(classId, exams, user, isTeacher) {
  const ids = exams.map((exam) => exam.id);
  if (!ids.length) return { byExam: new Map(), studentCount: 0 };
  const practiceIds = new Set(exams.filter((exam) => isPractice(exam.published_content?.settings)).map((exam) => exam.id));
  if (isTeacher) {
    const [{ rows }, { rows: [members] }] = await Promise.all([
      query(`
        SELECT exam_id,
          count(DISTINCT user_id) FILTER (WHERE status <> 'active' OR expires_at <= now())::integer AS submitted,
          count(*) FILTER (WHERE status <> 'active' OR expires_at <= now())::integer AS finished,
          count(*) FILTER (WHERE status = 'submitted')::integer AS to_grade,
          count(*) FILTER (WHERE status = 'active' AND (expires_at IS NULL OR expires_at > now()))::integer AS in_progress
        FROM exam_attempts a WHERE exam_id = ANY($1) AND NOT ${runsClass("a.user_id", "$2")} GROUP BY exam_id
      `, [ids, classId]),
      query("SELECT count(*)::integer AS total FROM class_members WHERE class_id = $1 AND role = 'student'", [classId]),
    ]);
    const byExam = new Map(rows.map((row) => [row.exam_id, {
      submitted: row.submitted, toGrade: row.to_grade, inProgress: row.in_progress,
      ...(practiceIds.has(row.exam_id) ? { attempts: row.finished } : {}),
    }]));
    return { byExam, studentCount: members.total };
  }
  const { rows } = await query(`
    SELECT DISTINCT ON (a.exam_id) a.*, v.content, v.released_at AS version_released_at,
      count(*) OVER (PARTITION BY a.exam_id)::integer AS attempt_total
    FROM exam_attempts a JOIN exam_versions v ON v.exam_id = a.exam_id AND v.version = a.exam_version
    WHERE a.user_id = $1 AND a.exam_id = ANY($2)
    ORDER BY a.exam_id, a.started_at DESC
  `, [user.id, ids]);
  // Practice results are visible as soon as an attempt is finished, so the best score needs no release check.
  const { rows: bests } = practiceIds.size ? await query(`
    SELECT a.exam_id, max(s.score) AS best
    FROM exam_attempts a
    JOIN exam_versions v ON v.exam_id = a.exam_id AND v.version = a.exam_version
    CROSS JOIN LATERAL (SELECT COALESCE(sum((g.value->>'score')::numeric), 0) AS score FROM jsonb_each(a.grades) g) s
    WHERE a.user_id = $1 AND a.exam_id = ANY($2) AND a.status <> 'active' AND v.content->'settings'->>'mode' = 'practice'
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v.content->'questions') q
        WHERE q->>'type' = 'code' AND jsonb_array_length(COALESCE(q->'testCases', '[]'::jsonb)) > 0
          AND a.answers->>(q->>'id') ~ '[^[:space:]]' AND a.grades->(q->>'id')->>'score' IS NULL
      )
    GROUP BY a.exam_id
  `, [user.id, [...practiceIds]]) : { rows: [] };
  const bestByExam = new Map(bests.map((row) => [row.exam_id, Math.round(100 * Number(row.best)) / 100]));
  const now = Date.now();
  const byExam = new Map(rows.map((attempt) => {
    const expired = attempt.status === "active" && attempt.expires_at && +attempt.expires_at <= now;
    scheduleCodeGrading(attempt);
    const view = serializeAttempt(null, attempt, false);
    return [attempt.exam_id, {
      attempts: attempt.attempt_total, status: expired ? "expired" : attempt.status,
      score: view.score, maxScore: view.maxScore, resultsVisible: view.resultsVisible,
      ...(view.codeGrading ? { codeGrading: true } : {}),
      ...(practiceIds.has(attempt.exam_id) ? { bestScore: bestByExam.get(attempt.exam_id) ?? null } : {}),
    }];
  }));
  return { byExam };
}

export async function routes(ctx, parts) {
  const [, classId, group, suppliedExamId, action, suppliedAttemptId, attemptAction] = parts;
  if (parts[0] !== "classes" || group !== "exams") return;
  validId(classId);
  const request = ctx.request;
  const method = request.method;
  const user = ctx.user ?? await requireUser(request);
  const access = await requireClass(user, classId);
  const isTeacher = access.canManage;
  if (parts.length === 3 && method === "GET") {
    const { rows } = await query(`
      SELECT e.*, v.content AS published_content, ${examPeople}
      FROM exams e
      LEFT JOIN exam_versions v ON v.exam_id = e.id AND v.version = e.current_version
      WHERE e.class_id = $1 AND ($2 OR e.current_version IS NOT NULL)
      ORDER BY ${listOrder("e", "e.created_at")}
    `, [classId, isTeacher]);
    const exams = rows.map((exam) => serializeExam(exam, isTeacher ? exam.draft : exam.published_content, { summary: true, draft: isTeacher }));
    if (ctx.user) return json({ exams });
    const { byExam, studentCount } = await listProgress(classId, rows, user, isTeacher);
    return json({
      exams: exams.map((exam) => ({ ...exam, progress: byExam.get(exam.id) ?? null })),
      ...(isTeacher ? { studentCount } : {}),
    });
  }
  if (parts.length === 3 && method === "POST") {
    ensureTeacher(isTeacher);
    await rateLimitStorage(user.id);
    const content = normalizeExam(await readJson(request, { maxBytes: maxExamBytes }));
    const { rows } = await query("INSERT INTO exams (id, class_id, author_id, draft) VALUES ($1,$2,$3,$4) RETURNING *", [randomUUID(), classId, user.id, JSON.stringify(content)]);
    return json({ exam: serializeExam({ ...rows[0], author_name: user.name }, content, { includeKeys: true, draft: true }) }, 201);
  }
  // 순서 바꾸기: the teacher's order of the class's exams, which students see too.
  if (parts.length === 4 && suppliedExamId === "order" && method === "PUT") {
    ensureTeacher(isTeacher);
    return saveOrder(request, "exams", classId);
  }

  const examId = validId(suppliedExamId);
  if (parts.length === 4 && method === "GET") {
    const exam = await readExam(db, classId, examId, { student: !isTeacher });
    if (!isTeacher && !exam.published_content) throw invalidPath();
    // Everyone gets their own attempts: teachers can take their class's exams too.
    const attempts = ctx.user ? [] : (await listAttempts(exam, user.id, !isTeacher)).map((attempt) => serializeAttempt(exam, attempt, isTeacher));
    const count = isTeacher && !ctx.user ? await studentAttemptCount(db, exam) : undefined;
    if (!isTeacher) {
      const content = exam.published_content;
      const documents = isPdfOnlyExam(content) ? { documents: examDocuments(content, pdfOnlyDocumentAccess(exam)) } : {};
      return json({ exam: { ...serializeExam(exam, content, { summary: true }), questions: [], passages: [], ...documents }, attempts });
    }
    return json({
      exam: serializeExam(exam, isTeacher ? exam.draft : exam.published_content, { includeKeys: isTeacher, draft: isTeacher }),
      attempts, attemptCount: count,
    });
  }
  if (parts.length === 4 && method === "PUT") {
    ensureTeacher(isTeacher);
    await rateLimitStorage(user.id);
    const payload = await readJson(request, { maxBytes: maxExamBytes });
    return transaction(async (client) => {
      const exam = await readExam(client, classId, examId, { lock: "update" });
      const format = exam.draft.format ?? "authored";
      if (payload?.format != null && payload.format !== format) throw new HttpError(409, "저장된 시험의 유형은 변경할 수 없습니다.");
      const content = normalizeExam(payload?.format == null && payload && typeof payload === "object" && !Array.isArray(payload)
        ? { ...payload, format } : payload, false, { documents: exam.draft.documents });
      const saved = await writeDraft(client, examId, content);
      return json({ exam: serializeExam({ ...saved, published_content: exam.published_content, author_name: exam.author_name, publisher_name: exam.publisher_name }, content, { includeKeys: true, draft: true }) });
    });
  }
  if (parts.length === 6 && action === "documents" && ["POST", "DELETE"].includes(method)) {
    ensureTeacher(isTeacher);
    const kind = suppliedAttemptId;
    if (!documentTypes.includes(kind)) throw new HttpError(400, "PDF 종류를 선택해 주세요.");
    const prior = await readExam(db, classId, examId);
    if (prior.draft.format !== "pdf") throw new HttpError(409, "PDF 시험에만 원본 PDF를 올릴 수 있습니다.");
    if (method === "POST") await rateLimitStorage(user.id);
    const upload = method === "POST" ? await readExamUpload(request) : null;
    return transaction(async (client) => {
      const exam = await readExam(client, classId, examId, { lock: "update" });
      const documents = { ...exam.draft.documents };
      if (upload) documents[kind] = await insertExamDocument(client, examId, kind, upload);
      else delete documents[kind];
      const content = { ...exam.draft, documents };
      const saved = await writeDraft(client, examId, content);
      await removeUnusedExamDocuments(client, examId, documents);
      return json({ exam: serializeExam({ ...saved, published_content: exam.published_content, author_name: exam.author_name, publisher_name: exam.publisher_name }, content, { includeKeys: true, draft: true }), ...(upload ? { document: documents[kind] } : {}) }, upload ? 201 : 200);
    });
  }
  if (parts.length === 4 && method === "DELETE") {
    ensureTeacher(isTeacher);
    const { rowCount } = await query(`
      DELETE FROM exams e WHERE e.id = $1 AND e.class_id = $2 AND ${runsClass("$3", "e.class_id")}
    `, [examId, classId, user.id]);
    if (!rowCount) throw invalidPath();
    return json({ deleted: true });
  }

  if (parts.length === 5 && action === "duplicate" && method === "POST") {
    ensureTeacher(isTeacher);
    await rateLimitStorage(user.id);
    return transaction(async (client) => {
      const exam = await readExam(client, classId, examId, { lock: "update" });
      const { documents: oldDocuments, ...draft } = exam.draft;
      let content = { ...draft, title: draft.title.slice(0, 150) + " (복제)", settings: { ...draft.settings, opensAt: null, closesAt: null } };
      const id = randomUUID();
      const { rows: [copy] } = await client.query("INSERT INTO exams (id, class_id, author_id, draft) VALUES ($1,$2,$3,$4) RETURNING *", [id, classId, user.id, JSON.stringify(content)]);
      if (content.format === "pdf") {
        const documents = await duplicateExamDocuments(client, exam, id);
        content = { ...content, documents };
        const saved = await writeDraft(client, id, content);
        return json({ exam: serializeExam({ ...saved, author_name: user.name }, content, { includeKeys: true, draft: true }) }, 201);
      }
      return json({ exam: serializeExam({ ...copy, author_name: user.name }, content, { includeKeys: true, draft: true }) }, 201);
    });
  }

  if (parts.length === 5 && ["publish", "unpublish", "release"].includes(action) && method === "POST") {
    ensureTeacher(isTeacher);
    if (action === "publish") await rateLimitStorage(user.id);
    return transaction(async (client) => {
      const exam = await readExam(client, classId, examId, { lock: "update" });
      if (action === "release") {
        if (!exam.current_version) throw new HttpError(409, "먼저 시험을 게시해 주세요.");
        await client.query("UPDATE exam_versions SET released_at = COALESCE(released_at, now()) WHERE exam_id = $1", [examId]);
        const { rows } = await client.query("UPDATE exams SET released_at = COALESCE(released_at, now()) WHERE id = $1 RETURNING *", [examId]);
        return json({ exam: serializeExam({ ...rows[0], published_content: exam.published_content, author_name: exam.author_name, publisher_name: exam.publisher_name }, exam.draft, { includeKeys: true, draft: true }) });
      }

      if (action === "unpublish") {
        const { rows } = await client.query("UPDATE exams SET current_version = NULL, published_at = NULL, published_by = NULL, released_at = NULL WHERE id = $1 RETURNING *", [examId]);
        return json({ exam: serializeExam({ ...rows[0], author_name: exam.author_name }, exam.draft, { includeKeys: true, draft: true }) });
      }

      const content = normalizeExam(exam.draft, true, { documents: exam.draft.documents });
      const { rows: [latest] } = await client.query("SELECT COALESCE(MAX(version), 0) AS version FROM exam_versions WHERE exam_id = $1", [examId]);
      const version = latest.version + 1;
      await client.query("INSERT INTO exam_versions (exam_id, version, content) VALUES ($1,$2,$3)", [examId, version, JSON.stringify(content)]);
      const { rows } = await client.query("UPDATE exams SET current_version = $2, published_at = now(), published_by = $3, released_at = NULL WHERE id = $1 RETURNING *", [examId, version, user.id]);
      return json({ exam: serializeExam({ ...rows[0], published_content: content, author_name: exam.author_name, publisher_name: user.name }, content, { includeKeys: true, draft: true }) });
    });
  }

  if (action === "attempts" && parts.length === 5 && method === "POST") {
    if (ctx.user) throw new HttpError(403, "학생 계정으로 응시해 주세요.");
    const options = await readJson(request, { maxBytes: 1024, optional: true });
    const started = await startAttempt(classId, examId, user, isTeacher, options?.oneByOne === true);
    // Going on with an attempt brings back what was saved of its notes.
    if (started.attempt.status === "active") started.attempt.workspace = await readWorkspace(db, started.attempt.id);
    return json(started);
  }

  // 처음부터 다시 응시 (the exam page's 응시하기 and 한 문제씩 풀기 while an attempt is in
  // progress, or 풀이 초기화 → 새로 응시하기): the attempt in progress is handed in as it stands,
  // and a new one starts with its own time, if the student has an attempt left. `oneByOne` picks
  // the new attempt's mode; without it the new one is in the same mode as the old.
  if (action === "attempts" && parts.length === 7 && attemptAction === "restart" && method === "POST") {
    if (ctx.user) throw invalidPath();
    const options = await readSubmission(request);
    if (options?.oneByOne !== undefined && typeof options.oneByOne !== "boolean") throw new HttpError(400, "풀이 방식을 확인해 주세요.");
    const attempt = await readAttempt(db, examId, validId(suppliedAttemptId));
    if (attempt.user_id !== user.id) throw invalidPath();
    const started = await startAttempt(classId, examId, user, isTeacher, options?.oneByOne ?? attempt.one_by_one, {
      finishing: attempt.id, answers: options?.answers ?? null, workspace: options?.workspace,
    });
    started.attempt.workspace = await readWorkspace(db, started.attempt.id);
    return json(started);
  }

  // The asker's earlier conversations with the AI helper about this attempt, to show again, from
  // the questions that may be asked about now; DELETE ?question= clears one from their chat.
  if (action === "attempts" && parts.length === 7 && attemptAction === "assistant" && ["GET", "DELETE"].includes(method)) {
    if (ctx.user) throw invalidPath();
    const exam = await readExam(db, classId, examId, { student: !isTeacher });
    const attempt = await readAttempt(db, examId, validId(suppliedAttemptId));
    if (attempt.user_id !== user.id && !isTeacher) throw invalidPath();
    // Numbered as the asker sees the questions, as the AI log numbered them.
    const material = attemptPayload(exam, attempt, isTeacher && (attempt.user_id !== user.id || attempt.status !== "active"));
    if (method === "DELETE") {
      const questions = material.exam.questions;
      const index = questions.findIndex((item) => item.id === new URL(request.url).searchParams.get("question"));
      if (index < 0) throw new HttpError(404, "문항을 찾을 수 없습니다.");
      await clearHistory(user, "attempt", attempt.id, questions[index].id, questions[index].number || String(index + 1));
      return json({ cleared: true });
    }
    const checked = attempt.status === "active" && attempt.one_by_one && attempt.user_id === user.id;
    if (!material.attempt.resultsVisible && !checked) return json({ threads: {} });
    const askable = material.attempt.resultsVisible ? undefined : (id) => Object.hasOwn(attempt.checked, id);
    return json({ threads: await examHistory(user, attempt, material.exam.questions, askable) });
  }

  // The AI helper answers questions about a finished attempt once its results are visible to
  // the asker, and during 한 문제씩 풀기 about the questions already checked. It reads no lock,
  // since its answer streams for long.
  if (action === "attempts" && parts.length === 7 && attemptAction === "assistant" && method === "POST") {
    if (ctx.user) throw invalidPath();
    const exam = await readExam(db, classId, examId, { student: !isTeacher });
    const attempt = await readAttempt(db, examId, validId(suppliedAttemptId));
    if (attempt.user_id !== user.id && !isTeacher) throw invalidPath();
    const reviewing = isTeacher && (attempt.user_id !== user.id || attempt.status !== "active");
    const material = attemptPayload(exam, attempt, reviewing);
    const about = { classId, examId, attemptId: attempt.id };
    if (material.attempt.resultsVisible) return answerQuestion(request, user, material, undefined, about);
    // 한 문제씩 풀기: a question already checked, with its key shown, may be asked about.
    if (attempt.status === "active" && attempt.one_by_one && attempt.user_id === user.id) {
      const grades = Object.fromEntries(Object.entries(attempt.checked).filter(([, grade]) => Number.isFinite(grade.score)));
      return answerQuestion(request, user, { ...material, attempt: { ...material.attempt, grades } }, (id) => Object.hasOwn(attempt.checked, id), about);
    }
    throw new HttpError(403, "결과가 공개된 뒤에 AI 도우미를 이용할 수 있어요.");
  }

  // A teacher grading by hand asks the AI for a score and feedback on the essays (or one of
  // them); nothing is saved until the teacher saves the grades.
  if (action === "attempts" && parts.length === 7 && attemptAction === "ai-grade" && method === "POST") {
    ensureTeacher(isTeacher);
    const options = await readJson(request, { maxBytes: 1024, optional: true });
    await readExam(db, classId, examId);
    const attempt = await readAttempt(db, examId, validId(suppliedAttemptId));
    if (attempt.status === "active") throw new HttpError(409, "제출한 응시만 채점할 수 있습니다.");
    const questions = essaysToGrade(attempt, { questionId: typeof options?.questionId === "string" ? options.questionId : null, regrade: true });
    if (!questions.length) throw new HttpError(400, "AI가 채점할 서술형 답안이 없어요.");
    const settings = await gradingSettings();
    if (!settings) throw new HttpError(503, "AI 채점을 쓰려면 관리자가 AI 도우미를 켜야 해요.");
    const results = await gradeEssays(settings, attempt, questions, request.signal, { userId: user.id, classId });
    const suggestions = Object.fromEntries(Object.entries(results).filter(([, grade]) => !grade.error));
    const errors = Object.fromEntries(Object.entries(results).filter(([, grade]) => grade.error).map(([id, grade]) => [id, grade.error]));
    return json({ suggestions, errors });
  }

  if (action === "attempts" && parts.length === 6 && method === "DELETE") {
    if (ctx.user) throw invalidPath();
    ensureTeacher(isTeacher);
    const attemptId = validId(suppliedAttemptId);
    const { rowCount } = await query(`
      DELETE FROM exam_attempts a USING exams e
      WHERE a.id = $1 AND a.exam_id = $2 AND e.id = a.exam_id AND e.class_id = $3
        AND ${runsClass("$4", "e.class_id")} AND NOT ${runsClass("a.user_id", "e.class_id")}
    `, [attemptId, examId, classId, user.id]);
    if (!rowCount) throw invalidPath();
    return new Response(null, { status: 204 });
  }

  if (action === "attempts" && (parts.length === 6 || parts.length === 7)) {
    const attemptId = validId(suppliedAttemptId);
    const reading = parts.length === 6 && method === "GET";
    const saving = parts.length === 6 && method === "PUT";
    const submitting = parts.length === 7 && attemptAction === "submit" && method === "POST";
    const grading = parts.length === 7 && attemptAction === "grade" && method === "PUT";
    const checking = parts.length === 7 && attemptAction === "check" && method === "POST";
    const storing = parts.length === 7 && attemptAction === "notes" && method === "PUT";
    const resetting = parts.length === 7 && attemptAction === "reset" && method === "POST";
    // Through MCP (ctx.user) a teacher only reads and grades attempts.
    if ((ctx.user && !(isTeacher && (reading || grading))) || !(reading || saving || submitting || grading || checking || storing || resetting)) throw invalidPath();
    if (grading) ensureTeacher(isTeacher);
    const parsed = storing ? await readJson(request, { maxBytes: maxNotesBytes })
      : saving || grading || checking ? await readJson(request, { maxBytes: maxAnswerBytes })
        : submitting ? await readSubmission(request) : null;
    const viewerId = ctx.user ? null : user.id;
    // The results screen already has the archived notes when it polls for new grades.
    const omitArchivedNotes = reading && new URL(request.url).searchParams.get("workspace") === "0";
    // A teacher's own attempt in progress is shown as to any student, without answer keys;
    // once it is finished, and for students' attempts, teachers get the full review.
    const review = (attempt) => isTeacher && (attempt.user_id !== user.id || attempt.status !== "active");
    const result = await transaction(async (client) => {
      const exam = await readExam(client, classId, examId, { lock: "share", student: !isTeacher });
      let attempt = await readAttempt(client, examId, attemptId, true);
      if (attempt.user_id !== user.id && !(isTeacher && (grading || reading))) throw invalidPath();
      const now = Date.now();
      // A timer-triggered submission can include the last notes even if the clock just reached
      // zero. Existing answer deadlines still apply and already-ended attempts stay read-only.
      if (submitting && attempt.status === "active" && parsed?.workspace !== undefined) {
        await writeWorkspace(client, attemptId, parseWorkspace(parsed.workspace, attempt));
      }
      if (exam.current_version != null) attempt = await finishIfExpired(client, attempt, now);
      if (reading) {
        scheduleCodeGrading(attempt);
        const notesViewer = omitArchivedNotes && attempt.status !== "active" ? null : viewerId;
        const payload = await attemptWithWorkspace(client, exam, attempt, review(attempt), notesViewer);
        if (attempt.status === "active" && attempt.user_id === user.id) {
          payload.attempt.newAttempts = await newAttemptsLeft(client, exam, user.id, isTeacher, now);
        }
        return json(payload);
      }

      if (grading) {
        if (attempt.status === "active") throw new HttpError(409, "제출한 응시만 채점할 수 있습니다.");
        if (!parsed?.grades || typeof parsed.grades !== "object" || Array.isArray(parsed.grades)) {
          throw new HttpError(400, "문항별 점수와 피드백을 입력해 주세요.");
        }
        const grades = {...attempt.grades};
        for (const question of attempt.content.questions) {
          if (!Object.hasOwn(parsed.grades, question.id)) continue;
          const grade = parsed.grades[question.id];
          if (!grade || !Number.isFinite(grade.score) || grade.score < 0 || grade.score > question.points ||
              typeof (grade.feedback ?? "") !== "string" || (grade.feedback ?? "").length > 5000 || (grade.feedback && (!grade.feedback.isWellFormed() || grade.feedback.includes("\u0000")))) {
            throw new HttpError(400, "문항 배점 및 피드백을 확인해 주세요.");
          }
          // A grade the teacher took over unchanged from the AI is still marked as the AI's.
          grades[question.id] = { score: Math.round(grade.score * 100) / 100, feedback: grade.feedback?.trim() ?? "", ...(grade.ai === true ? { ai: true } : {}) };
        }
        const status = Object.keys(grades).length === attempt.content.questions.length ? "graded" : "submitted";
        await client.query("UPDATE exam_attempts SET grades = $2, status = $3 WHERE id = $1", [attemptId, JSON.stringify(grades), status]);
        return json({ attempt: serializeAttempt(exam, { ...attempt, grades, status }, true) });
      }

      if (attempt.status !== "active") return json(await attemptWithWorkspace(client, exam, attempt, review(attempt), viewerId));
      if (storing) return json({ savedAt: await writeWorkspace(client, attemptId, parseWorkspace(parsed, attempt)) });
      if (resetting) {
        // Starts over: the answers (but a question 한 문제씩 풀기 already checked), notes and
        // flags go. The time limit is not reset, so the clock keeps running.
        const kept = keepChecked({}, attempt);
        await client.query("UPDATE exam_attempts SET answers = $2 WHERE id = $1", [attemptId, JSON.stringify(kept)]);
        const savedAt = await writeWorkspace(client, attemptId, { notes: {}, flags: [], position: 0 });
        const payload = attemptPayload(exam, { ...attempt, answers: kept }, false);
        payload.attempt.workspace = { notes: {}, flags: [], position: 0, savedAt };
        payload.attempt.newAttempts = await newAttemptsLeft(client, exam, user.id, isTeacher, now);
        return json(payload);
      }
      const answers = keepChecked(saving || checking || parsed?.answers != null ? sanitizeAnswers(parsed?.answers, attempt.content, attempt.layout) : attempt.answers, attempt);
      if (checking) {
        // 한 문제씩 풀기: grades one question and shows its key; its answer is final from now on.
        if (!attempt.one_by_one) throw new HttpError(409, "한 문제씩 풀기에서만 문항별로 채점할 수 있어요.");
        const question = attempt.content.questions.find((item) => item.id === parsed?.questionId);
        if (!question) throw new HttpError(404, "문항을 찾을 수 없습니다.");
        const aiEssay = checksEssayWithAi(attempt, question, answers);
        if (Object.hasOwn(attempt.checked, question.id)) {
          const grade = attempt.checked[question.id];
          return saveCheck(client, exam, attempt, question.id, grade, answers, aiEssay && !Number.isFinite(grade.score));
        }
        const only = { ...attempt.content, questions: [question] };
        if (codeQuestionsToGrade(only, answers).length) return { attempt, question, answers, grader: "code" };
        if (aiEssay) {
          // Save the input before releasing the row. A reset or edit during AI grading can then
          // invalidate the result even if the user originally had no answer saved.
          await client.query("UPDATE exam_attempts SET answers = $2 WHERE id = $1", [attemptId, JSON.stringify(answers)]);
          return { attempt: { ...attempt, answers }, question, answers, grader: "essay" };
        }
        const grade = gradeObjective(only, attempt.layout, answers)[question.id] ?? {};
        return saveCheck(client, exam, attempt, question.id, grade, answers);
      }
      if (submitting) {
        const finished = await finishAttempt(client, attempt, answers, now);
        return json(await attemptWithWorkspace(client, exam, finished, review(finished), viewerId));
      }
      await client.query("UPDATE exam_attempts SET answers = $2 WHERE id = $1", [attemptId, JSON.stringify(answers)]);
      return json({ attempt: serializeAttempt(exam, { ...attempt, answers }, false) });
    });
    if (result instanceof Response) return result;

    // The code worker and AI provider can be slow. Leave the row unlocked while they run.
    const { attempt: original, question, answers, grader } = result;
    const aiCheck = grader === "essay" ? beginEssayCheck(original, question, request.signal, { userId: user.id, classId }) : null;
    try {
      const grade = aiCheck
        ? await aiCheck.result
        : (await gradeCode({ questions: [question] }, answers, { wait: false }))[question.id];
      if (!aiCheck && !grade) throw new HttpError(503, "코드 채점이 바빠요. 잠시 후 다시 시도해 주세요.");
      const latestAccess = await requireClass(user, classId);
      return await transaction(async (client) => {
        const exam = await readExam(client, classId, examId, { lock: "share", student: !latestAccess.canManage });
        const current = await readAttempt(client, examId, attemptId, true);
        if (current.user_id !== user.id) throw invalidPath();
        const attempt = exam.current_version == null ? current : await finishIfExpired(client, current, Date.now());
        if (attempt.status !== "active") {
          return json(await attemptWithWorkspace(client, exam, attempt, latestAccess.canManage, viewerId));
        }
        if (Object.hasOwn(attempt.checked, question.id)) {
          return json({
            ...attemptPayload(exam, attempt, false),
            ...(aiCheck && !Number.isFinite(attempt.checked[question.id].score) ? { aiGradingDeferred: true } : {}),
          });
        }

        const value = answers[question.id];
        if (attempt.answers[question.id] !== original.answers[question.id] && attempt.answers[question.id] !== value) {
          throw new HttpError(409, "답안이 바뀌었어요. 새 답안으로 다시 채점해 주세요.");
        }
        const merged = isDeepStrictEqual(attempt.answers, original.answers) ? answers : { ...attempt.answers, [question.id]: value };
        return saveCheck(client, exam, attempt, question.id, grade ?? {}, keepChecked(merged, attempt), Boolean(aiCheck && !grade));
      });
    } finally {
      aiCheck?.release?.();
    }
  }

  if (parts.length === 5 && (action === "results" || action === "results.csv") && method === "GET") {
    ensureTeacher(isTeacher);
    const exam = await readExam(db, classId, examId);
    const content = exam.published_content ?? (await query(`
      SELECT content FROM exam_versions WHERE exam_id = $1 ORDER BY version DESC LIMIT 1
    `, [exam.id])).rows[0]?.content ?? exam.draft;
    const attempts = await listAttempts(exam);
    const serialized = attempts.map((attempt) => serializeAttempt(exam, attempt, true));
    if (!isPractice(content.settings)) {
      if (action === "results") return json({ attempts: serialized, items: getAnalytics(content, attempts) });
      const rows = [["이름", "응시 시작", "제출 시간", "상태", "점수", "총점"], ...serialized.map((attempt) => [
        attempt.studentName, attempt.startedAt?.toISOString(), attempt.submittedAt?.toISOString(), attempt.status, attempt.score, attempt.maxScore
      ])];
      return csvResponse(rows);
    }
    // Practice exams: each attempt is numbered per student, students get a best/latest summary,
    // and item analytics count only each student's first finished attempt, since later tries
    // follow the answers and explanations shown after every submission.
    const rounds = new Map();
    const firstTries = new Map();
    for (let index = attempts.length - 1; index >= 0; index--) {
      const attempt = attempts[index];
      const round = (rounds.get(attempt.user_id) ?? 0) + 1;
      rounds.set(attempt.user_id, round);
      serialized[index].round = round;
      if (attempt.status !== "active" && !firstTries.has(attempt.user_id)) firstTries.set(attempt.user_id, attempt);
    }
    const students = new Map();
    for (const attempt of serialized) {
      if (attempt.status === "active" || attempt.score == null) continue;
      const summary = students.get(attempt.studentId);
      if (!summary) {
        students.set(attempt.studentId, {
          studentId: attempt.studentId, studentName: attempt.studentName, attempts: 1,
          bestScore: attempt.score, latestScore: attempt.score, maxScore: attempt.maxScore, latestAt: attempt.submittedAt,
        });
      } else {
        summary.attempts += 1;
        summary.bestScore = Math.max(summary.bestScore, attempt.score);
      }
    }
    if (action === "results") {
      return json({ attempts: serialized, students: [...students.values()], items: getAnalytics(content, [...firstTries.values()]), itemBasis: "first" });
    }
    const rows = [["이름", "회차", "응시 시작", "제출 시간", "상태", "점수", "총점"], ...serialized.map((attempt) => [
      attempt.studentName, attempt.round, attempt.startedAt?.toISOString(), attempt.submittedAt?.toISOString(), attempt.status, attempt.score, attempt.maxScore
    ])];
    return csvResponse(rows);
  }

  if (parts.length === 5 && action === "pdf" && method === "GET") {
    if (ctx.user) ensureTeacher(isTeacher);
    const exam = await readExam(db, classId, examId, { student: !isTeacher });
    const params = new URL(request.url).searchParams;
    const type = params.get("type") ?? "question";
    if (!documentTypes.includes(type)) throw new HttpError(400, "PDF 종류를 선택해 주세요.");
    let attemptId = params.get("attemptId");
    let source = exam.draft;
    let layout = null;
    const pdfOnly = !isTeacher && !attemptId && isPdfOnlyExam(exam.published_content);
    if (pdfOnly) {
      if (!pdfOnlyDocumentAccess(exam).includes(type)) throw invalidPath();
      source = exam.published_content;
    } else if (!isTeacher) {
      if (!exam.published_content || (exam.published_content.format !== "pdf" && type !== "question")) throw invalidPath();
      if (!attemptId) {
        const { rows } = await query("SELECT id FROM exam_attempts WHERE exam_id = $1 AND user_id = $2 ORDER BY started_at DESC LIMIT 1", [examId, user.id]);
        attemptId = rows[0]?.id;
      }
      if (!attemptId) throw new HttpError(409, "시험에 응시하면 문제지 PDF를 다운로드할 수 있습니다.");
    }
    // The edition the paper prints: the attempt's, the published one, or (for a draft with
    // changes not yet published) the next.
    let version = !attemptId && exam.current_version && exam.published_content && !hasUnpublishedChanges(exam.draft, exam.published_content) ? exam.current_version : null;
    if (attemptId) {
      let attempt = await readAttempt(db, examId, validId(attemptId));
      version = attempt.exam_version;
      if (!isTeacher && attempt.user_id !== user.id) throw invalidPath();
      if (!isTeacher && attempt.content.format === "pdf") {
        const now = Date.now();
        if (attempt.status === "active" && attempt.expires_at && +attempt.expires_at <= now) {
          attempt = await transaction(async (client) => {
            await examPublication(client, classId, examId, { lock: true, student: true });
            return finishIfExpired(client, await readAttempt(client, examId, attempt.id, true), now);
          });
        }
        const inProgress = attempt.status === "active" && type === "question";
        if (!inProgress && !canSeeResults({ released_at: attempt.version_released_at }, attempt.content, attempt, now)) throw invalidPath();
      }
      source = attempt.content;
      layout = attempt.layout;
    }
    if (source.format === "pdf") {
      const range = request.headers.has("if-range") ? null : request.headers.get("range");
      const download = await readExamDocument(db, examId, type, source.documents?.[type], range);
      if (!isTeacher) await examPublication(db, classId, examId, { student: true, version: pdfOnly ? exam.current_version : undefined });
      return download;
    }
    if (!isTeacher && type !== "question") throw invalidPath();

    const content = presentContent(source, layout, type !== "question");
    if (type === "question") content.edition = await paperEdition(db, exam, version);
    let output;
    try {
      output = await examPdf(content, type);
    } catch (err) {
      console.error("Exam PDF error", err.code ?? err.name);
      throw new HttpError(503, "시험지 PDF를 생성하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
    if (!isTeacher) await examPublication(db, classId, examId, { student: true });
    return pdfDownload(output, content.title + "-" + type + ".pdf");
  }

  throw invalidPath();
}
