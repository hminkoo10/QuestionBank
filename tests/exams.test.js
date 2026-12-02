import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import pg from "pg";
import { canSeeResults, gradeObjective, normalizeExam, presentContent, sanitizeAnswers, buildLayout } from "../lib/exam-domain.js";
import { gradeCode } from "../lib/exam-code.js";
import { examHtml, examPdf } from "../lib/exam-pdf.js";

const examInput = {
  title: "수능형 모의고사",
  subject: "수학",
  description: "다음을 읽고 답하시오.",
  settings: {release: "manual", maxAttempts: 2, durationMinutes: 20, shuffleQuestions: true, shuffleChoices: true},
  passages: [{id:"reading", title:"공통 지문", content:"$x^2$를 읽으세요."}],
  questions: [
    {id:"choice", type:"single", prompt:"2+2는?", choices:["4","2","8"], correct:[0], points:3, explanation:"정답은 4입니다.", passageId:"reading"},
    {id:"multiple", type:"multiple", prompt:"짝수를 모두 고르시오.", choices:["2","3","4"], correct:[0,2], points:4, passageId:"reading"},
    {id:"word", type:"short", prompt:"영어 단어", correct:["Bar Baz"], points:2},
    {id:"write", type:"essay", prompt:"계산 과정을 설명하세요.", points:4},
    {id:"code", type:"code", prompt:"두 배로 반환하는 solve(input)을 작성하세요.", points:2, testCases:[{input:"2",output:"4"},{input:"6",output:"12"}]},
  ],
};

const exam = normalizeExam(examInput, true);

test("question snapshots expose shuffled choices while keeping keys and hidden grading cases private", () => {
  const layout = {order: ["code","write","word","choice","multiple"], choices: {code:[],write:[],word:[],choice:[1,2,0],multiple:[2,1,0]}};
  const student = presentContent(exam, layout, false);
  assert.deepEqual(student.questions[3].choices, ["2","8","4"]);
  for (const question of student.questions) {
    assert.equal("correct" in question, false);
    assert.equal("explanation" in question, false);
    assert.equal("testCases" in question, false);
  }
  assert.deepEqual(presentContent(exam, layout, true).questions[3].correct, [2]);
  const answers = sanitizeAnswers({choice:[2],multiple:[0,2],word:" Ｂａr  BAZ ",write:"내 답변",code:"function solve() {}"}, exam, layout);
  assert.deepEqual(gradeObjective(exam, layout, answers), {
    choice:{score:3,feedback:""}, multiple:{score:4,feedback:""}, word:{score:2,feedback:""},
  });
  assert.throws(() => sanitizeAnswers({choice:[0,1]}, exam, layout), {status:400});
  const shuffled = buildLayout(exam);
  assert.equal(shuffled.order.indexOf("choice") + 1, shuffled.order.indexOf("multiple"));
});

test("manual and deadline disclosure depend on the submitted attempt", () => {
  assert.equal(canSeeResults({}, exam, {status:"graded"}), false);
  assert.equal(canSeeResults({released_at:new Date()}, exam, {status:"active"}), false);
  assert.equal(canSeeResults({released_at:new Date()}, exam, {status:"graded"}), true);
  const deadlineExam = {...exam, settings:{release:"deadline", closesAt:"2026-11-30T00:00:00Z"}};
  assert.equal(canSeeResults({}, deadlineExam, {status:"graded"}, Date.parse("2026-11-29T00:00:00Z")), false);
  assert.equal(canSeeResults({}, deadlineExam, {status:"graded"}, Date.parse("2026-12-01T00:00:00Z")), true);
  assert.throws(() => normalizeExam({...examInput, settings:{release:"deadline"}}, true), {status:400});
});

test("PDF markup escapes user content, emits Korean layouts and math, and hides answer keys in question papers", () => {
  const adversarial = {...exam, title:'시험 <script id="malicious">alert(1)</script>', description:"$x^2$"};
  const question = examHtml(adversarial, "question");
  assert.match(question, /size: A4/);
  assert.match(question, /column-count: 2/);
  assert.match(question, /&lt;script/);
  assert.doesNotMatch(question, /<script|정답은 4입니다/);
  assert.match(question, /<math/);
  assert.match(examHtml(adversarial, "explanation"), /정답은 4입니다/);
});

test("production PDF rendering creates all three downloadable papers", {
  skip: !process.env.QB_CHROMIUM_PATH,
  timeout: 45000,
}, async () => {
  for (const type of ["question", "answer", "explanation"]) {
    const bytes = await examPdf(exam, type);
    assert(bytes.length > 1000);
    assert.equal(bytes.subarray(0, 5).toString("ascii"), "%PDF-");
  }
});

test("isolated code grader scores JavaScript test cases and terminates loops", async () => {
  const graded = await gradeCode(exam, {code:"const factor = 2; function solve(input) { return factor * Number(input); }"});
  assert.equal(graded.code.score, 2);
  const loop = await gradeCode(exam, {code:"function solve() { while (true) {} }"});
  assert.equal(loop.code.score, 0);
  const noHost = {...exam, questions:[{...exam.questions.at(-1), testCases:[{input:"",output:"undefined"}]}]};
  assert.equal((await gradeCode(noHost, {code:"function solve() { return typeof process; }"})).code.score, 2);
});

test("exam routes enforce timing, class scope, versioning, grading, manual release, and exports", {skip: !process.env.TEST_DATABASE_URL}, async () => {
  const database = process.env.TEST_DATABASE_URL;
  const schema = "exam_test_" + randomUUID().replaceAll("-", "");
  const setup = new pg.Pool({connectionString: database});
  await setup.query("CREATE SCHEMA " + schema);
  const scoped = new URL(database);
  scoped.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = scoped.href;
  const { getPool, query } = await import("../lib/db.js");
  const { routes } = await import("../lib/exams.js");
  const classId = randomUUID();
  const fixture = async (role, classRole) => {
    const id = randomUUID();
    const token = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    await query("INSERT INTO users(id,username,name,password_hash,role,status) VALUES ($1,$2,$3,'unused',$4,'active')", [id,id,role === "student" ? "=테스트 학생" : "테스트 교사",role]);
    await query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now() + interval '1 hour')", [hash,id]);
    if (classRole) await query("INSERT INTO class_members(class_id,user_id,role) VALUES ($1,$2,$3)", [classId,id,classRole]);
    return {id,cookie:"qb_session=" + token};
  };
  const base = ["classes",classId,"exams"].join("/");
  async function call(viewer, route = "", method = "GET", body) {
    const path = base + route;
    const response = await routes({request:new Request("https://test.example/api/" + path, {method, body:body === undefined ? undefined : JSON.stringify(body), headers:{cookie:viewer.cookie}})}, path.split("?")[0].split("/"));
    if (path.endsWith(".csv")) return response.text();
    return response.json();
  }
  const fails = (fn, status) => assert.rejects(fn, {status});

  try {
    for (const name of ["001-accounts", "002-exams", "004-credential-epoch"]) {
      await query(await readFile(new URL("../db/" + name + ".sql", import.meta.url), "utf8"));
    }
    await query("INSERT INTO classes(id,name,visibility) VALUES ($1,'모의고사 클래스','private')", [classId]);
    const teacher = await fixture("teacher", "owner");
    const student = await fixture("student", "student");
    const classmate = await fixture("student", "student");
    const outsider = await fixture("student");

    const future = {...examInput, settings:{...examInput.settings, opensAt:new Date(Date.now() + 3600000).toISOString()}};
    const draft = (await call(teacher, "", "POST", future)).exam;
    const path = "/" + draft.id;
    await fails(() => call(student, path), 404);
    await call(teacher, path + "/publish", "POST");
    const wait = await call(student, path);
    assert.deepEqual(wait.exam.questions, []);
    assert.equal(wait.exam.questionCount, 5);
    await fails(() => call(student, path + "/attempts", "POST"), 409);
    await fails(() => call(outsider, path), 404);
    await call(teacher, path, "PUT", examInput);
    await call(teacher, path + "/publish", "POST");
    assert.deepEqual((await call(student, path)).exam.questions, []);
    await fails(() => call(student, path + "/pdf"), 409);

    const [start, second] = await Promise.all([call(student, path + "/attempts", "POST"),call(student, path + "/attempts", "POST")]);
    assert.equal(start.attempt.id, second.attempt.id);
    const attemptPath = path + "/attempts/" + start.attempt.id;
    await fails(() => call(classmate, attemptPath), 404);
    await fails(() => call(teacher, path + "/unpublish", "POST"), 409);
    assert.equal((await call(teacher,path)).attemptCount, 1);
    await call(teacher, path, "PUT", {...examInput, title:"변경한 시험"});
    await call(teacher, path + "/publish", "POST");
    assert.equal((await call(student, attemptPath)).exam.title, "수능형 모의고사");
    const questions = Object.fromEntries(start.exam.questions.map((question) => [question.id,question]));
    const answers = {choice:[questions.choice.choices.indexOf("4")],multiple:[questions.multiple.choices.indexOf("2"),questions.multiple.choices.indexOf("4")],word:"bar baz",write:"계산 과정입니다.",code:"function solve(input) { return Number(input) * 2; }"};
    assert.deepEqual((await call(student, attemptPath, "PUT", {answers})).attempt.answers, answers);
    const submission = await call(student, attemptPath + "/submit", "POST");
    assert.equal(submission.attempt.status, "submitted");
    assert.equal(submission.attempt.score, null);
    assert.equal("correct" in submission.exam.questions[0], false);
    const grade = await call(teacher, attemptPath + "/grade", "PUT", {grades:{write:{score:3,feedback:"풀이가 정확합니다."}}});
    assert.equal(grade.attempt.score, 14);
    assert.equal(grade.attempt.status, "graded");
    assert.equal((await call(student, attemptPath)).attempt.resultsVisible, false);
    await call(teacher, path + "/release", "POST");
    const results = await call(student, attemptPath);
    assert.equal(results.attempt.resultsVisible, true);
    assert.equal(results.attempt.score, 14);
    assert.equal("testCases" in results.exam.questions.find((question) => question.id === "code"), false);
    assert.equal((await call(teacher, path + "/results")).items[0].correctCount, 1);
    assert.match(await call(teacher, path + "/results.csv"), /'=테스트 학생/);

    const retry = await call(student, path + "/attempts", "POST");
    const retryPath = path + "/attempts/" + retry.attempt.id;
    await query("UPDATE exam_attempts SET expires_at = now() - interval '1 minute' WHERE id = $1", [retry.attempt.id]);
    await fails(() => call(student, path + "/attempts", "POST"), 409);
    const late = await call(student, retryPath, "PUT", {answers:{word:"bar baz"}});
    assert.equal(late.attempt.status, "graded");
    assert.deepEqual(late.attempt.answers, {});
  } finally {
    await getPool().end();
    await setup.query("DROP SCHEMA " + schema + " CASCADE");
    await setup.end();
  }
});
