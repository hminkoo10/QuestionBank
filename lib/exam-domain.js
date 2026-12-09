import {DATE_RANGE_MESSAGE, yearInRange} from "./date-input.js";
import { randomInt, randomUUID } from "node:crypto";
import { HttpError } from "./db.js";
import { EXAM_MODES, PAPER_STYLES, isPdfOnlyExam, isPractice } from "./exam-modes.js";

export const subjects = ["국어", "영어", "수학", "사회", "과학", "프로그래밍"];
const types = ["single", "multiple", "short", "essay", "code"];
const releases = ["immediate", "deadline", "manual"];
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

function limitedText(value, length, label, required = false) {
  if (value == null) value = "";
  if (typeof value !== "string" || value.length > length || !value.isWellFormed() || invalidText.test(value) || (required && !value.trim())) {
    throw new HttpError(400, label + " 항목을 확인해 주세요.");
  }
  return value.trim();
}

function number(value, fallback, minimum, maximum, label) {
  if (value == null) return fallback;
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new HttpError(400, label + " 범위를 확인해 주세요.");
  }
  return value;
}

function questionPoints(value = 1) {
  const scaled = Math.round(value * 100);
  if (!Number.isFinite(value) || scaled < 1 || scaled > 10_000 || Math.abs(value * 100 - scaled) > 1e-7) {
    throw new HttpError(400, "배점은 0.01~100점 범위에서 소수점 둘째 자리까지 입력해 주세요.");
  }
  return scaled / 100;
}

function date(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT/.test(value) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new HttpError(400, "시험 시간에 시간대(Z 또는 +09:00 등)를 포함해 주세요.");
  }
  if (!yearInRange(value)) throw new HttpError(400, `시험 시간의 ${DATE_RANGE_MESSAGE}`);
  return new Date(value).toISOString();
}

function list(value, limit, label) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > limit) throw new HttpError(400, label + " 개수를 확인해 주세요.");
  return value;
}

function record(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, label + " 형식을 확인해 주세요.");
  return value;
}

function itemId(value, used) {
  const id = value || randomUUID();
  if (typeof id !== "string" || !/^[\da-zA-Z_-]{1,64}$/.test(id) || ["__proto__", "prototype", "constructor"].includes(id) || used.has(id)) {
    throw new HttpError(400, "문항 또는 지문의 ID가 유효하지 않습니다.");
  }
  used.add(id);
  return id;
}

// The texts of a written exam's PDF 양식 (see PAPER_STYLES) are all optional; an exam that sets
// none prints "mock" and stores nothing.
const paperLines = { heading: [120, "PDF 맨 위 시험 이름"], grade: [20, "학년 표시"], subtitle: [120, "제목 아래 줄"], date: [40, "시험일"], target: [60, "응시 대상"], code: [10, "과목코드"] };

function normalizePaper(value) {
  if (value == null) return null;
  const input = record(value, "PDF 양식");
  const style = input.style ?? "mock";
  if (!PAPER_STYLES.includes(style)) throw new HttpError(400, "PDF 양식을 확인해 주세요.");
  const paper = { style };
  for (const [key, [length, label]] of Object.entries(paperLines)) {
    const line = limitedText(input[key], length, label).replace(/\s+/gu, " ");
    if (line) paper[key] = line;
  }
  const quote = limitedText(input.quote, 600, "글귀").replace(/\r\n?/g, "\n");
  if (quote) paper.quote = quote;
  // Left out, the school paper has the usual four boxes; an empty list asks for none.
  if (input.approvals != null) {
    paper.approvals = list(input.approvals, 6, "결재란").map((role) => limitedText(role, 8, "결재란 칸 이름").replace(/\s+/gu, "")).filter(Boolean);
  }
  return style === "mock" && Object.keys(paper).length === 1 ? null : paper;
}

export function normalizeExam(payload, published = false, { documents = {} } = {}) {
  const input = record(payload, "시험");
  const title = limitedText(input.title, 160, "시험 제목", true);
  const format = input.format ?? "authored";
  if (format !== "authored" && format !== "pdf") throw new HttpError(400, "시험 유형을 선택해 주세요.");
  const pdf = format === "pdf";
  if (pdf && published && !documents.question) throw new HttpError(400, "시험을 게시하려면 문제지 PDF를 올려 주세요.");
  const questionInputs = list(input.questions, 100, "문항");
  const pdfOnly = isPdfOnlyExam({format, questions: questionInputs});
  const subjectLabel = limitedText(input.subjectLabel, 80, "상세 과목 이름");
  if (!subjects.includes(input.subject)) throw new HttpError(400, "과목을 선택해 주세요.");
  const options = record(input.settings ?? {}, "시험 설정");
  const mode = options.mode ?? "exam";
  if (!EXAM_MODES.includes(mode)) throw new HttpError(400, "시험 종류(시험 또는 모의시험)를 확인해 주세요.");
  const practice = mode === "practice";
  // Online practice has no default time limit, ignores maxAttempts and shows its results right
  // after submission. A PDF-only publication uses the selected file release policy.
  const settings = {
    mode,
    durationMinutes: number(options.durationMinutes, practice ? 0 : 60, 0, 720, "시험 제한시간"),
    maxAttempts: number(options.maxAttempts, 1, 1, 50, "응시 횟수"),
    opensAt: date(options.opensAt),
    closesAt: date(options.closesAt),
    shuffleQuestions: !pdf && options.shuffleQuestions === true,
    shuffleChoices: !pdf && options.shuffleChoices === true,
    release: practice && !pdfOnly ? "immediate" : options.release ?? (practice ? "immediate" : "manual"),
    // The AI grades essays on submission or when checked in 한 문제씩 풀기.
    aiGrading: options.aiGrading === true,
    // 한 문제씩 풀기 is offered on practice exams unless the teacher turns it off; kept as set when
    // the exam is not a practice one, for switching back.
    oneByOne: options.oneByOne !== false,
  };
  if ((!pdfOnly || settings.release === "deadline") && settings.opensAt && settings.closesAt && settings.opensAt >= settings.closesAt) {
    throw new HttpError(400, "시험 시작 시간이 종료 시간보다 빨라야 합니다.");
  }
  if (!releases.includes(settings.release) || (published && settings.release === "deadline" && !settings.closesAt)) {
    throw new HttpError(400, "정답을 종료 후에 공개하려면 종료 시간을 지정해 주세요.");
  }

  const passageIds = new Set();
  const passages = list(input.passages, 100, "공통 지문").map((value) => {
    const passage = record(value, "공통 지문");
    return { id: itemId(passage.id, passageIds), title: limitedText(passage.title, 160, "지문 제목"), content: limitedText(passage.content, 20000, "지문 내용", published) };
  });
  const questionIds = new Set();
  const questions = questionInputs.map((value, index) => {
    const item = record(value, "문항");
    if (!types.includes(item.type)) throw new HttpError(400, "지원하는 문항 유형을 선택해 주세요.");
    const choiceItem = item.type === "single" || item.type === "multiple";
    // Inline choices live in the question text or passage as ①…⑤ marks, so each choice may be just its number.
    const inlineChoices = choiceItem && !pdf && item.inlineChoices === true;
    let choices = choiceItem ? list(item.choices, 12, "선택지").map((choice) => limitedText(choice, 3000, "선택지", published && !inlineChoices)) : [];
    if (pdf && choiceItem && !choices.length) choices = ["①", "②", "③", "④", "⑤"];
    const correct = choiceItem || item.type === "short" ? list(item.correct, 12, "정답").map((answer) => {
      if (!choiceItem) return limitedText(answer, 300, "정답", true);
      if (!Number.isInteger(answer) || answer < 0 || answer >= choices.length) throw new HttpError(400, "정답 선택지가 유효하지 않습니다.");
      return answer;
    }) : [];
    // A single-choice question may accept several answers (중복 정답): any one of them scores.
    const distinctCorrect = [...new Set(correct)];
    if (published && ((choiceItem && choices.length < 2) || (!pdf && (choiceItem || item.type === "short") && !distinctCorrect.length))) {
      throw new HttpError(400, "선택지와 정답을 확인해 주세요.");
    }

    const passageId = item.passageId || null;
    if (passageId && !passageIds.has(passageId)) throw new HttpError(400, "문항의 공통 지문이 유효하지 않습니다.");
    const imageUrl = limitedText(item.imageUrl, 500000, "이미지");
    if (imageUrl && !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(imageUrl)) {
      throw new HttpError(400, "문항에는 PNG, JPEG, WebP 또는 GIF 이미지 파일을 추가해 주세요.");
    }
    const testCases = item.type === "code" ? list(item.testCases, 10, "코드 테스트 케이스").map((value) => {
      const test = record(value, "코드 테스트 케이스");
      return {input: limitedText(test.input, 4000, "테스트 입력"), output: limitedText(test.output, 4000, "테스트 출력")};
    }) : [];
    const questionNumber = limitedText(item.number, 20, "문항 번호") || (pdf ? String(index + 1) : "");
    const page = number(item.page, null, 1, 10000, "PDF 페이지");
    const passage = pdf ? "" : limitedText(item.passage, 20000, "문항 지문");
    // The private rubric and optional scoring policy only apply to essays.
    const rubric = item.type === "essay" ? limitedText(item.rubric, 5000, "채점 기준") : "";
    const partialCredit = item.type === "essay" ? item.partialCredit : undefined;
    if (partialCredit !== undefined && typeof partialCredit !== "boolean") {
      throw new HttpError(400, "서술형 문항의 부분점수 허용 여부를 확인해 주세요.");
    }
    if (published && partialCredit === true && !rubric) {
      throw new HttpError(400, `부분점수를 허용한 서술형 문항(${questionNumber || index + 1})의 채점 기준을 입력해 주세요.`);
    }
    return {
      id: itemId(item.id, questionIds), type: item.type, prompt: limitedText(item.prompt, 16000, "문항 내용", published && !pdf),
      ...(questionNumber ? { number: questionNumber } : {}), ...(pdf && page ? { page } : {}),
      points: questionPoints(item.points ?? 1), choices, correct: distinctCorrect,
      explanation: limitedText(item.explanation, 10000, "해설"), passageId, imageUrl,
      ...(passage ? { passage } : {}), ...(inlineChoices ? { inlineChoices } : {}), ...(rubric ? { rubric } : {}),
      ...(partialCredit !== undefined ? { partialCredit } : {}),
      table: list(item.table, 40, "표").map((row) => list(row, 15, "표 열").map((cell) => limitedText(cell, 500, "표 내용"))),
      language: item.type === "code" ? "javascript" : null, testCases,
    };
  });
  if (published && !pdf && !questions.length) throw new HttpError(400, "시험을 게시하려면 문항을 추가해 주세요.");
  if (questions.reduce((count, item) => count + item.testCases.length, 0) > 30) {
    throw new HttpError(400, "시험 하나에 코드 테스트 케이스를 최대 30개 추가할 수 있습니다.");
  }
  // A PDF exam prints the teacher's own file, so it has no paper settings.
  const paper = pdf ? null : normalizePaper(input.paper);
  return {
    title, subject: input.subject, description: limitedText(input.description, 5000, "시험 설명"),
    format, ...(subjectLabel ? { subjectLabel } : {}), ...(pdf ? { documents } : {}), ...(paper ? { paper } : {}), settings, passages, questions,
  };
}

function shuffled(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function buildLayout(exam) {
  const blocks = new Map();
  for (const question of exam.questions) {
    const key = question.passageId ? "passage:" + question.passageId : "question:" + question.id;
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(question.id);
  }
  const groups = [...blocks.values()];
  const order = exam.settings.shuffleQuestions ? shuffled(groups).flat() : exam.questions.map((question) => question.id);
  const choices = Object.fromEntries(exam.questions.map((question) => {
    const indexes = question.choices.map((_, index) => index);
    return [question.id, exam.settings.shuffleChoices && !question.inlineChoices ? shuffled(indexes) : indexes];
  }));
  return { order, choices };
}

export function presentContent(content, layout, includeKeys, includeTests = includeKeys) {
  const source = new Map(content.questions.map((question) => [question.id, question]));
  const items = layout ? layout.order.map((id) => source.get(id)) : content.questions;
  const questions = items.map((question) => {
    const { correct, explanation, testCases, rubric, ...visible } = question;
    const indexes = layout?.choices[question.id] ?? question.choices.map((_, index) => index);
    visible.choices = indexes.map((index) => question.choices[index]);
    if (!includeKeys) return visible;
    return {
      ...visible, correct: indexes.length ? correct.map((index) => indexes.indexOf(index)) : correct, explanation,
      ...(includeTests ? { testCases, ...(rubric ? { rubric } : {}) } : {}),
    };
  });
  const { documents: ignoredDocuments, ...rest } = content;
  return { ...rest, questions };
}

export function sanitizeAnswers(value, content, layout) {
  const input = record(value, "응답");
  return Object.fromEntries(content.questions.flatMap((question) => {
    if (!Object.hasOwn(input, question.id)) return [];
    const answer = input[question.id];
    if (question.type === "single" || question.type === "multiple") {
      if (!Array.isArray(answer) || answer.length > (question.type === "single" ? 1 : layout.choices[question.id].length) ||
          answer.some((index) => !Number.isInteger(index) || index < 0 || index >= layout.choices[question.id].length)) {
        throw new HttpError(400, "응답 선택지가 유효하지 않습니다.");
      }
      return [[question.id, [...new Set(answer)]]];
    }
    if (typeof answer !== "string" || answer.length > 16000 || !answer.isWellFormed() || invalidText.test(answer)) throw new HttpError(400, "응답 내용을 확인해 주세요.");
    return [[question.id, answer]];
  }));
}

function normalizedAnswer(value) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export function gradeObjective(content, layout, answers) {
  return Object.fromEntries(content.questions.flatMap((question) => {
    const answer = answers[question.id];
    let correct;
    if (question.type === "single" || question.type === "multiple") {
      if (content.format === "pdf" && !question.correct.length && answer?.length) return [];
      const selected = (answer ?? []).map((index) => layout.choices[question.id][index]);
      correct = question.type === "single"
        ? selected.length === 1 && question.correct.includes(selected[0])
        : question.correct.length > 0 && selected.length === question.correct.length && selected.every((index) => question.correct.includes(index));
    } else if (question.type === "short") {
      if (content.format === "pdf" && !question.correct.length && answer?.trim()) return [];
      correct = typeof answer === "string" && question.correct.some((expected) => normalizedAnswer(answer) === normalizedAnswer(expected));
    } else if (!answer?.trim()) {
      correct = false;
    } else {
      return [];
    }
    return [[question.id, { score: correct ? question.points : 0, feedback: "" }]];
  }));
}

export function resultsAreReleased(exam, content, now = Date.now()) {
  if (content.settings.release === "immediate" || (isPractice(content.settings) && !isPdfOnlyExam(content))) return true;
  if (content.settings.release === "deadline") return Boolean(content.settings.closesAt && Date.parse(content.settings.closesAt) <= now);
  return Boolean(exam.released_at);
}

export function canSeeResults(exam, content, attempt, now = Date.now()) {
  return attempt.status !== "active" && resultsAreReleased(exam, content, now);
}
