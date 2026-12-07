import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { examPdf, graphPng } from "../lib/exam-pdf.js";

const graph = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="10"/></svg>';

function controlledBrowsers(t, queueLimit) {
  const oldLimit = process.env.QB_RENDER_MAX_PENDING;
  process.env.QB_RENDER_MAX_PENDING = String(queueLimit);
  const started = [];
  const waiters = [];
  const jobs = [];
  t.after(() => {
    if (oldLimit === undefined) delete process.env.QB_RENDER_MAX_PENDING;
    else process.env.QB_RENDER_MAX_PENDING = oldLimit;
    for (const job of jobs) job.finish();
  });

  t.mock.method(chromium, "launch", async () => {
    const result = Promise.withResolvers();
    const job = { closed: false, kind: null, finish: () => result.resolve(Buffer.from(job.kind ?? "preview")) };
    jobs.push(job);
    function draw(kind) {
      job.kind = kind;
      if (waiters.length) waiters.shift()(job);
      else started.push(job);
      return result.promise;
    }
    const page = {
      setContent: async () => {}, emulateMedia: async () => {}, evaluate: async () => {},
      locator: () => ({ first: () => ({ screenshot: () => draw("PNG") }) }),
      pdf: () => draw("PDF"),
    };
    return {
      newContext: async () => ({ route: async () => {}, newPage: async () => page }),
      close: async () => {
        job.closed = true;
        result.reject(new Error("Browser closed"));
      },
    };
  });
  return () => started.length ? Promise.resolve(started.shift()) : new Promise(resolve => waiters.push(resolve));
}

test("the render queue rejects excess work and an abort releases only its own slot", { timeout: 10000 }, async t => {
  const started = controlledBrowsers(t, 1);
  const cancelledActive = new AbortController();
  const first = assert.rejects(graphPng(graph, { signal: cancelledActive.signal }), { name: "AbortError" });
  const active = await started();
  const running = [graphPng(graph), graphPng(graph)];
  const peers = await Promise.all(running.map(() => started()));

  const cancelledPending = new AbortController();
  const pending = assert.rejects(graphPng(graph, { signal: cancelledPending.signal }), { name: "AbortError" });
  await assert.rejects(graphPng(graph), { status: 503 });
  cancelledPending.abort();
  await pending;

  const next = graphPng(graph);
  cancelledActive.abort();
  await first;
  assert.equal(active.closed, true);
  assert.ok(peers.every(job => !job.closed));
  (await started()).finish();
  assert.equal((await next).toString(), "PNG");
  for (const job of peers) job.finish();
  assert.deepEqual((await Promise.all(running)).map(bytes => bytes.toString()), ["PNG", "PNG"]);
});

test("pending graphs leave room for a coalesced exam PDF", { timeout: 10000 }, async t => {
  const started = controlledBrowsers(t, 32);
  const running = [graphPng(graph), graphPng(graph), graphPng(graph)];
  const filling = await Promise.all(running.map(() => started()));
  const pending = Array.from({ length: 4 }, () => graphPng(graph));
  await assert.rejects(graphPng(graph), { status: 503 });

  const exam = { title: "렌더 대기열 시험", subject: "수학", questions: [], settings: {} };
  const pdf = examPdf(exam, "answer");
  const repeated = examPdf(exam, "answer");
  filling[0].finish();
  for (let index = 0; index < 4; index++) {
    const job = await started();
    assert.equal(job.kind, "PNG");
    job.finish();
  }
  const pdfJob = await started();
  assert.equal(pdfJob.kind, "PDF");
  pdfJob.finish();
  const bytes = await pdf;
  assert.strictEqual(await repeated, bytes);
  assert.strictEqual(await examPdf(exam, "answer"), bytes);
  for (const job of filling.slice(1)) job.finish();
  await Promise.all([...running, ...pending]);
});
