import { spawn } from "node:child_process";
import path from "node:path";

let pending = 0;

async function evaluate(jobs) {
  if (pending >= 3) return null;
  pending += 1;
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
    pending -= 1;
  }
}

export async function gradeCode(content, answers) {
  const questions = content.questions.filter((question) => question.type === "code" && question.testCases.length && answers[question.id]?.trim());
  if (!questions.length) return {};
  const evaluated = await evaluate(questions.map((question) => ({ id: question.id, source: answers[question.id], testCases: question.testCases })));
  if (!evaluated) return {};
  return Object.fromEntries(questions.map((question) => {
    const result = evaluated[question.id];
    const score = Math.round(100 * question.points * result.passed / result.total) / 100;
    return [question.id, { score, feedback: `테스트 ${result.passed}/${result.total} 통과` }];
  }));
}
