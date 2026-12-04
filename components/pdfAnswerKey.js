const circled = [..."①②③④⑤⑥⑦⑧⑨⑩⑪⑫"];
const rowLimit = 100;
const typePrefixes = [
  ["single", /^(?:객관식|객관|single)(?=\s|:|$)/i],
  ["multiple", /^(?:복수 선택|복수선택|복수|multiple)(?=\s|:|$)/i],
  ["short", /^(?:단답형|단답|short)(?=\s|:|$)/i],
  ["essay", /^(?:서술형|서술|essay)(?=\s|:|$)/i],
  ["code", /^(?:코드 작성|코드|code)(?=\s|:|$)/i],
];
const isChoiceType = type => type === "single" || type === "multiple";

export function pdfChoices(count = 5) {
  return circled.slice(0, count);
}

export function newPdfQuestion(number) {
  return {
    id: crypto.randomUUID(), number: String(number), page: null, type: "single",
    prompt: "", choices: pdfChoices(), correct: [], points: 1, explanation: "",
    language: null, testCases: [],
  };
}

function normalizeDigits(text) {
  return text.replace(/[０-９．：，＋／；　]/g, character => character.normalize("NFKC"));
}

function recognizeChoices(text) {
  if (!/^[\d①-⑳,\s+/·]+$/.test(text)) return null;
  const indexes = [];
  for (const part of text.split(/[,\s+/·]+/).filter(Boolean)) {
    if (/^[①-⑫]+$/.test(part)) indexes.push(...[...part].map(item => circled.indexOf(item)));
    else if (/^\d{1,2}$/.test(part) && Number(part) >= 1 && Number(part) <= circled.length) indexes.push(Number(part) - 1);
    else return false;
  }
  return [...new Set(indexes)];
}

function parseLine(raw, index) {
  const normalized = normalizeDigits(raw.trim());
  const cells = normalized.split("\t");
  let source = normalized;
  let rawPoints;
  if (cells.length === 3 && /^\d{1,3}$/.test(cells[0].trim()) && /^[+-]?[\d.]+$/.test(cells[2].trim())) {
    source = cells.slice(0, 2).join(" ");
    rawPoints = cells[2].trim();
  }
  const numbered = /^(\d{1,3})(?:\s*[.)번:]\s*|\s+)/.exec(source);
  const number = numbered ? String(Number(numbered[1])) : String(index + 1);
  if (Number(number) < 1 || Number(number) > 999) throw new Error("문항 번호는 1부터 999 사이여야 합니다.");
  let value = numbered ? source.slice(numbered[0].length).trim() : source;
  let page;
  const pageSuffix = /\s*\[(?:p(?:age)?|쪽)[:. ]*(\d{1,5})\]\s*$/i.exec(value);
  if (pageSuffix) {
    page = Number(pageSuffix[1]);
    if (page < 1 || page > 10000) throw new Error("PDF 쪽 번호는 1부터 10000 사이여야 합니다.");
    value = value.slice(0, pageSuffix.index).trim();
  }
  const scoreSuffix = /(?:^|\s)(?:\[([+-]?[\d.]+)\s*점?\]|\(([+-]?[\d.]+)\s*점\)|([+-]?[\d.]+)\s*점)\s*$/.exec(value);
  if (scoreSuffix) {
    rawPoints = scoreSuffix[1] ?? scoreSuffix[2] ?? scoreSuffix[3];
    value = value.slice(0, scoreSuffix.index).trim();
  }
  const points = rawPoints == null ? undefined : Number(rawPoints);
  if (points != null && (!/^(?:\d{1,3}(?:\.\d{1,2})?|\.\d{1,2})$/.test(rawPoints) || points < 0.01 || points > 100)) {
    throw new Error("배점은 0.01부터 100 사이에서 소수점 둘째 자리까지 입력하세요.");
  }

  let type;
  const prefix = typePrefixes.find(([, pattern]) => pattern.test(value));
  if (prefix) {
    type = prefix[0];
    value = value.replace(prefix[1], "").replace(/^\s*:\s*/, "").trim();
  }
  const manual = !value || /^(?:[-–—]|수동(?: 채점)?)$/.test(value);
  const detected = type && !isChoiceType(type) ? null : recognizeChoices(value);
  if (detected === false || (isChoiceType(type) && !manual && !detected)) {
    throw new Error("선택지 번호는 ①~⑫ 또는 1~12를 사용하세요. 숫자 단답은 단답: 뒤에 적으세요.");
  }
  type ??= manual || detected?.length === 1 ? "single" : detected ? "multiple" : "short";
  if ((type === "essay" || type === "code") && !manual) throw new Error("서술형과 코드는 배점만 입력하고 상세 설정에서 채점 기준을 추가하세요.");
  const correct = manual || type === "essay" || type === "code" ? []
    : isChoiceType(type) ? detected
      : [...new Set(value.split(/[|｜]/).map(answer => answer.trim()).filter(Boolean))];
  if (correct.some(answer => typeof answer === "string" && answer.length > 300) || correct.length > 12) {
    throw new Error("단답 정답은 300자 이내로 최대 12개까지 입력하세요.");
  }
  return {number, type, correct, points, page};
}

export function parsePdfAnswerKey(raw) {
  let lines = raw.split(/\r?\n/).map((line, index) => ({line: line.trim(), position: index + 1})).filter(item => item.line);
  if (lines[0] && /^(?:문항\s*번호|번호|number)\s+(?:정답|답안|answer)(?:\s+(?:배점|points))?$/i.test(lines[0].line)) {
    lines = lines.slice(1);
  }
  if (lines.length === 1 && /^(?:[①-⑫][,\s]+)+[①-⑫]$/.test(lines[0].line)) {
    lines = lines[0].line.split(/[,\s]+/).map((line, index) => ({line, position: index + 1}));
  }
  if (!lines.length) return {rows: [], errors: ["붙여넣을 문항 번호와 정답을 입력하세요."]};
  if (lines.length > rowLimit) return {rows: [], errors: ["문항을 최대 100개까지 붙여넣을 수 있습니다."]};
  const seen = new Set();
  const rows = [];
  const errors = [];
  lines.forEach(({line, position}, index) => {
    try {
      const row = parseLine(line, index);
      if (seen.has(row.number)) throw new Error(row.number + "번 문항이 두 번 들어 있습니다.");
      seen.add(row.number);
      rows.push(row);
    } catch (error) {
      errors.push(position + "번째 줄 · " + error.message);
    }
  });
  return {rows, errors};
}

export function mergePdfAnswerKey(previous, parsed) {
  const incoming = new Map(parsed.map(row => [row.number, row]));
  const updated = [];
  function merge(old, row) {
    const count = Math.max(old.choices?.length || 5, ...row.correct.filter(answer => typeof answer === "number").map(answer => answer + 1));
    return {
      ...old, ...row, points: row.points ?? old.points, page: row.page ?? old.page,
      ...(row.type !== old.type ? {partialCredit: row.type === "essay" ? false : undefined} : {}),
      choices: isChoiceType(row.type) ? pdfChoices(count) : [],
      language: row.type === "code" ? "javascript" : null,
      testCases: row.type === "code" ? old.testCases ?? [] : [],
    };
  }
  for (const item of previous) {
    const row = incoming.get(String(item.number).trim());
    updated.push(row ? merge(item, row) : item);
    incoming.delete(String(item.number).trim());
  }
  for (const row of incoming.values()) updated.push(merge(newPdfQuestion(row.number), row));
  return updated;
}
