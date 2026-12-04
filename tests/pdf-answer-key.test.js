import assert from "node:assert/strict";
import test from "node:test";
import {mergePdfAnswerKey, newPdfQuestion, parsePdfAnswerKey} from "../components/pdfAnswerKey.js";

test("PDF key imports numbered, circled, short, manual and spreadsheet answers", () => {
  const {rows, errors} = parsePdfAnswerKey([
    "문항 번호\t정답\t배점",
    "1. ③ 3.25점",
    "2. ①④ [2]",
    "3. 단답: 17 | 십칠 2점 [p.2]",
    "4. 서술 5점",
    "5. 코드 4점",
    "6\t⑪\t.5",
  ].join("\n"));
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map(({number, type, correct, points, page}) => [number, type, correct, points, page ?? null]), [
    ["1", "single", [2], 3.25, null],
    ["2", "multiple", [0, 3], 2, null],
    ["3", "short", ["17", "십칠"], 2, 2],
    ["4", "essay", [], 5, null],
    ["5", "code", [], 4, null],
    ["6", "single", [10], 0.5, null],
  ]);
});

test("PDF key recognizes sequential circled answers and rejects invalid rows", () => {
  const oneLine = parsePdfAnswerKey("③ ② ⑤");
  assert.deepEqual(oneLine.errors, []);
  assert.deepEqual(oneLine.rows.map(({correct}) => correct), [[2], [1], [4]]);
  const invalid = parsePdfAnswerKey("1. ③\n1. ⑤\n2. ⑬\n3. ⑤ 2.345점\n4. ③ 0.001점\n5. 단답: 한강 1점 [p.0]");
  assert.equal(invalid.rows.length, 1);
  assert.equal(invalid.errors.length, 5);
  assert.match(invalid.errors[0], /2번째.*두 번/);
});

test("PDF key merges by printed number and keeps identity, existing score and page", () => {
  const original = {...newPdfQuestion(1), page: 3, points: 2.25, explanation: "이전 해설"};
  const {rows} = parsePdfAnswerKey("1. ②⑤\n2. ⑪ 4점 [p.4]");
  const [merged, added] = mergePdfAnswerKey([original], rows);
  assert.equal(merged.id, original.id);
  assert.equal(merged.points, 2.25);
  assert.equal(merged.page, 3);
  assert.equal(merged.explanation, "이전 해설");
  assert.equal(merged.type, "multiple");
  assert.deepEqual(merged.correct, [1, 4]);
  assert.equal(added.choices.length, 11);
  assert.equal(added.page, 4);
});

test("PDF key reads 객관식 with two circled answers as one 중복 정답 question", () => {
  const {rows, errors} = parsePdfAnswerKey("1. 객관식 ②④ 3점\n2. ②④");
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map(({type, correct}) => [type, correct]), [["single", [1, 3]], ["multiple", [1, 3]]]);
});

test("PDF key preserves existing essay grading policies and starts new essays with partial credit off", () => {
  const rubric = "핵심 개념 2점, 근거 1점";
  const existing = [
    {...newPdfQuestion(1), type: "essay", partialCredit: true, rubric},
    {...newPdfQuestion(2), type: "essay"},
    newPdfQuestion(3),
  ];
  const {rows} = parsePdfAnswerKey("1. 서술 3점\n2. 서술 3점\n3. 서술 3점\n4. 서술 3점");
  const essays = mergePdfAnswerKey(existing, rows);
  assert.deepEqual(essays.map(essay => essay.partialCredit), [true, undefined, false, false]);
  assert.equal(essays[0].rubric, rubric);
});
