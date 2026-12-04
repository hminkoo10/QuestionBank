import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { gradeCode } from "../lib/exam-code.js";

const database = process.env.TEST_DATABASE_URL;
const codeAnswer = "function solve(input) { return 2 * Number(input); }";

test("large code exams are split within the worker's input and time limits", async () => {
  const questions = Array.from({ length: 30 }, (_, index) => ({
    id: "code" + index, type: "code", points: 1, testCases: [{ input: "4", output: "8" }],
  }));
  const source = "/*" + "값".repeat(15000) + "*/" + codeAnswer;
  const answers = Object.fromEntries(questions.map(({id}) => [id, source]));
  assert(Buffer.byteLength(JSON.stringify(answers)) > 1_000_000);

  const grades = await gradeCode({ questions }, answers);
  assert.deepEqual(questions.map(({id}) => grades[id]?.score), Array(30).fill(1));
});

test("busy workers do not block submissions or freeze unchecked code answers", { skip: !database, timeout: 20000 }, async () => {
  const schema = "code_grading_test_" + randomUUID().replaceAll("-", "");
  const setup = new pg.Pool({ connectionString: database });
  await setup.query("CREATE SCHEMA " + schema);
  const scoped = new URL(database);
  scoped.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = scoped.href;
  const { getPool, query } = await import("../lib/db.js");
  const { routes } = await import("../lib/exams.js");
  const classId = randomUUID();

  async function account(role) {
    const id = randomUUID();
    const token = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(token).digest("hex");
    await query("INSERT INTO users (id,username,name,password_hash,role,status) VALUES ($1,$2,'테스트','unused','user','active')", [id,id]);
    await query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now() + interval '1 hour')", [hash,id]);
    await query("INSERT INTO class_members (class_id,user_id,role) VALUES ($1,$2,$3)", [classId,id,role]);
    return "qb_session=" + token;
  }

  async function call(cookie, suffix = "", method = "GET", body) {
    const path = "classes/" + classId + "/exams" + suffix;
    const request = new Request("https://test.example/api/" + path, {
      method, headers: { cookie }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await routes({ request }, path.split("/"))).json();
  }

  let blockers;
  try {
    const directory = new URL("../db/", import.meta.url);
    const migrations = (await readdir(directory)).filter((name) => /^\d+-.+\.sql$/.test(name)).sort();
    for (const name of migrations) await query(await readFile(new URL(name, directory), "utf8"));
    await query("INSERT INTO classes (id,name) VALUES ($1,'코드 채점')", [classId]);
    const teacher = await account("owner");
    const submitting = await account("student");
    const checking = await account("student");

    const questions = ["first", "second"].map((id) => ({
      id, type: "code", prompt: "입력을 두 배로 반환하세요.", points: 2, testCases: [{ input: "4", output: "8" }],
    }));
    const input = { title: "코드 채점", subject: "프로그래밍", settings: { mode: "practice", durationMinutes: 0 }, questions };
    const created = await call(teacher, "", "POST", input);
    const examPath = "/" + created.exam.id;
    await call(teacher, examPath + "/publish", "POST");
    const whole = await call(submitting, examPath + "/attempts", "POST");
    const one = await call(checking, examPath + "/attempts", "POST", { oneByOne: true });
    const wholePath = examPath + "/attempts/" + whole.attempt.id;
    const onePath = examPath + "/attempts/" + one.attempt.id;

    const slow = { questions: Array.from({length: 3}, (_, index) => ({
      id: "load" + index, type: "code", points: 1,
      testCases: Array.from({length: 10}, (_, item) => ({ input: String(item), output: "unused" })),
    })) };
    const slowAnswers = Object.fromEntries(slow.questions.map(({ id }) => [id, "function solve() { while (true) {} }"]));
    let workersFinished = false;
    blockers = Promise.all(Array.from({length: 3}, () => gradeCode(slow, slowAnswers))).finally(() => { workersFinished = true; });

    const submitted = await call(submitting, wholePath + "/submit", "POST", { answers: { first: codeAnswer, second: codeAnswer } });
    assert.equal(workersFinished, false, "submission completed before the saturated workers");
    assert.equal(submitted.attempt.status, "submitted");
    assert.equal(submitted.attempt.score, null);
    assert.equal(submitted.attempt.codeGrading, true);
    const { rows: [persisted] } = await query("SELECT status, answers, submitted_at FROM exam_attempts WHERE id = $1", [whole.attempt.id]);
    assert.equal(persisted.status, "submitted");
    assert.deepEqual(persisted.answers, { first: codeAnswer, second: codeAnswer });
    assert(persisted.submitted_at instanceof Date);
    const list = await call(submitting);
    assert.equal(list.exams[0].progress.bestScore, null, "an unfinished code score does not enter practice statistics");

    await assert.rejects(
      () => call(checking, onePath + "/check", "POST", { questionId: "first", answers: { first: codeAnswer } }),
      { status: 503, message: /잠시 후 다시/ },
    );
    const { rows: [busy] } = await query("SELECT checked, answers FROM exam_attempts WHERE id = $1", [one.attempt.id]);
    assert.deepEqual(busy.checked, {});
    assert.deepEqual(busy.answers, {});
    // A check saved by the previous implementation stays unlocked even after clearing its answer.
    await query("UPDATE exam_attempts SET answers = $2, checked = $3 WHERE id = $1", [one.attempt.id, JSON.stringify({ first: codeAnswer }), JSON.stringify({ first: {} })]);
    const cleared = await call(checking, onePath, "PUT", { answers: {} });
    assert.deepEqual(cleared.attempt.checked, {});
    const revised = "function solve(input) { return Number(input) + Number(input); }";
    const saved = await call(checking, onePath, "PUT", { answers: { first: revised } });
    assert.equal(saved.attempt.answers.first, revised);
    await call(teacher, wholePath + "/grade", "PUT", { grades: { first: { score: 1.5, feedback: "교사 채점" } } });

    await blockers;
    let finished;
    for (let retry = 0; retry < 100; retry++) {
      finished = (await call(submitting, wholePath)).attempt;
      if (!finished.codeGrading) break;
      await delay(25);
    }
    assert.equal(finished.status, "graded");
    assert.deepEqual(finished.grades.first, { score: 1.5, feedback: "교사 채점" });
    assert.equal(finished.grades.second.score, 2);
    assert.equal(finished.score, 3.5);
    assert.equal((await call(submitting)).exams[0].progress.bestScore, 3.5);

    const checked = (await call(checking, onePath + "/check", "POST", { questionId: "first", answers: { first: revised } })).attempt;
    assert.equal(checked.checked.first.score, 2);
    assert.equal(checked.answers.first, revised);
  } finally {
    await blockers;
    await getPool().end();
    await setup.query("DROP SCHEMA " + schema + " CASCADE");
    await setup.end();
  }
});
