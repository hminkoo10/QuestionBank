import { spawn } from "node:child_process";
import path from "node:path";

const workerLimit = 3;
const waitingLimit = 24;
const testsPerWorker = 10;
let pending = 0;
const waiting = [];

// Callers that wait for a worker must have released their database transaction.
async function acquireWorker(wait) {
  if (pending < workerLimit) {
    pending += 1;
    return true;
  }
  if (!wait || waiting.length >= waitingLimit) return false;
  await new Promise((resolve) => waiting.push(resolve));
  return true;
}

async function evaluate(jobs, wait) {
  if (!await acquireWorker(wait)) return null;
  try {
    return await new Promise((resolve) => {
      const worker = spawn(process.execPath, ["--max-old-space-size=64", path.join(process.cwd(), "lib", "exam-code-worker.mjs")], {
        cwd: process.cwd(),
        env: { LANG: "C.UTF-8" },
        stdio: ["pipe", "pipe", "ignore"],
      });
      let output = "";
      const timeout = setTimeout(() => worker.kill("SIGKILL"), 5500);
      worker.stdout.on("data", (chunk) => {
        output += chunk.toString("utf8");
        if (output.length > 10000) worker.kill("SIGKILL");
      });
      worker.stdin.on("error", () => {});
      worker.once("error", () => {
        clearTimeout(timeout);
        resolve(null);
      });
      worker.once("close", (code) => {
        clearTimeout(timeout);
        if (code !== 0) return resolve(null);
        try {
          resolve(JSON.parse(output));
        } catch {
          resolve(null);
        }
      });
      worker.stdin.end(JSON.stringify(jobs));
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else pending -= 1;
  }
}

export function codeQuestionsToGrade(content, answers, grades = {}) {
  return content.questions.filter((question) => (
    question.type === "code" && question.testCases?.length &&
    typeof answers[question.id] === "string" && answers[question.id].trim() &&
    !Number.isFinite(grades[question.id]?.score)
  ));
}

export async function gradeCode(content, answers, { wait = true } = {}) {
  const questions = codeQuestionsToGrade(content, answers);
  if (!questions.length) return {};
  // Keep each worker within its execution and input limits. A failed batch does not discard
  // grades already obtained from the other questions.
  const batches = [[]];
  let cases = 0;
  for (const question of questions) {
    if (cases + question.testCases.length > testsPerWorker && cases > 0) {
      batches.push([]);
      cases = 0;
    }
    batches.at(-1).push(question);
    cases += question.testCases.length;
  }

  const grades = [];
  for (const batch of batches) {
    const jobs = batch.map(({ id, testCases }) => ({ id, source: answers[id], testCases }));
    const evaluated = await evaluate(jobs, wait);
    if (!evaluated) continue;
    for (const { id, testCases, points } of batch) {
      const result = evaluated[id];
      if (!result || result.total !== testCases.length || !Number.isInteger(result.passed) || result.passed < 0 || result.passed > result.total) continue;
      const score = Math.round(100 * points * result.passed / result.total) / 100;
      grades.push([id, { score, feedback: `테스트 ${result.passed}/${result.total} 통과` }]);
    }
  }
  return Object.fromEntries(grades);
}
