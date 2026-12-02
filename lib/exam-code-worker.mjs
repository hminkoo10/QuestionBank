import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";

const chunks = [];
let total = 0;
for await (const chunk of process.stdin) {
  total += chunk.length;
  if (total > 1_000_000) process.exit(1);
  chunks.push(chunk);
}
const jobs = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const quickjs = await getQuickJS();

function run(source, input) {
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(8 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 115));
  const context = runtime.newContext();
  try {
    const sourceResult = context.evalCode(source, "submission.js");
    if (sourceResult.error) {
      sourceResult.error.dispose();
      return null;
    }
    sourceResult.value.dispose();
    const inputLiteral = JSON.stringify(input);
    const result = context.evalCode(`String(((answer) =>
      typeof answer === "string" ? answer : JSON.stringify(answer))(solve(${inputLiteral})))`, "test.js");
    if (result.error) {
      result.error.dispose();
      return null;
    }
    try {
      if (context.typeof(result.value) !== "string") return null;
      return context.getString(result.value).trim().slice(0, 4001);
    } finally {
      result.value.dispose();
    }
  } catch {
    return null;
  } finally {
    context.dispose();
    runtime.dispose();
  }
}

const results = Object.fromEntries(jobs.map((job) => {
  const passed = job.testCases.reduce((sum, test) => sum + Number(run(job.source, test.input) === test.output.trim()), 0);
  return [job.id, { passed, total: job.testCases.length }];
}));
process.stdout.write(JSON.stringify(results));
