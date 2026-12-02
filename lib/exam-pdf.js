import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import katex from "katex";
import { chromium } from "playwright-core";

const numbers = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫"];

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
}

function richText(value) {
  const pattern = /```[a-zA-Z0-9_-]*[ \t]*\n([\s\S]*?)```|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|`([^`\n]+)`/g;
  let position = 0;
  let output = "";
  for (const match of value.matchAll(pattern)) {
    output += escapeText(value.slice(position, match.index));
    if (match[1] !== undefined) output += "<pre><code>" + escapeText(match[1].trimEnd()) + "</code></pre>";
    if (match[2] || match[3]) {
      output += katex.renderToString(match[2] ?? match[3], { displayMode: Boolean(match[2]), output: "mathml", throwOnError: false, trust: false, maxExpand: 100 });
    }
    if (match[4]) output += "<code>" + escapeText(match[4]) + "</code>";
    position = match.index + match[0].length;
  }
  return output + escapeText(value.slice(position));
}

function answerLine(question) {
  const correct = question.correct ?? [];
  if (!correct.length && question.type === "code") return "코드 평가";
  if (!correct.length) return "선생님 채점";
  return correct.map((answer) => Number.isInteger(answer) ? numbers[answer] : escapeText(answer)).join(", ");
}

export function examHtml(exam, type) {
  const suffix = {question: "문제지", answer: "정답지", explanation: "해설지"}[type];
  const passages = new Map(exam.passages.map((passage) => [passage.id, passage]));
  const rendered = new Set();
  const sections = exam.questions.map((question, index) => {
    if (type !== "question") {
      const explanation = type === "explanation" && question.explanation ? `<div class="text explain">${richText(question.explanation)}</div>` : "";
      return `<article><p class="short-result"><b>${index + 1}.</b> ${answerLine(question)} <small>[${question.points}점]</small></p>${explanation}</article>`;
    }

    const passage = passages.get(question.passageId);
    const passageHtml = passage && !rendered.has(passage.id)
      ? `<aside>${passage.title ? `<h3>${escapeText(passage.title)}</h3>` : ""}<div class="text">${richText(passage.content)}</div></aside>`
      : "";
    if (passage) rendered.add(passage.id);
    const image = question.imageUrl && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(question.imageUrl)
      ? `<img src="${escapeText(question.imageUrl)}" alt="문항 그림">` : "";
    const table = question.table.length
      ? `<table>${question.table.map((row, rowIndex) => `<tr>${row.map((cell) => {
          const tag = rowIndex ? "td" : "th";
          return `<${tag}>${richText(cell)}</${tag}>`;
        }).join("")}</tr>`).join("")}</table>`
      : "";
    const choices = question.choices.length
      ? `<ol>${question.choices.map((choice, choiceIndex) => `<li><span>${numbers[choiceIndex]}</span><div class="text">${richText(choice)}</div></li>`).join("")}</ol>`
      : `<div class="answer-space ${question.type === "essay" || question.type === "code" ? "long" : ""}"></div>`;
    return `${passageHtml}<article><div class="prompt"><b>${index + 1}.</b><div class="text">${richText(question.prompt)} <small>[${question.points}점]</small></div></div>${image}${table}${choices}</article>`;
  }).join("");

  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapeText(exam.title)} ${suffix}</title>
<style>
  @page { size: A4; margin: 14mm 13mm 15mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #171717; font: 10pt/1.6 "Noto Serif CJK KR", serif; }
  h1,h2,h3,p { margin: 0; }
  header { border-bottom: 2px solid #151515; padding: 5mm 0 3mm; margin-bottom: 6mm; }
  header h2 { font-size: 18pt; }
  header p { font-size: 9pt; }
  .cover { text-align: center; border: 2px solid #151515; margin-top: 23mm; padding: 21mm 7mm 12mm; min-height: 204mm; break-after: page; }
  .cover h1 { line-height: 1.3; font-size: 32pt; margin: 10mm 0 8mm; }
  .cover .subject { border-block: 1px solid #151515; padding: 5mm; font-size: 18pt; font-weight: 700; }
  .cover .fields { margin-top: 16mm; word-spacing: 7mm; font-size: 13pt; }
  .cover .description { margin: 14mm auto 0; padding: 7mm; width: 82%; border: 1px solid #999; text-align: left; }
  .columns { column-count: 2; column-gap: 10mm; column-rule: 1px solid #888; }
  article { break-inside: avoid; margin: 0 0 6mm; }
  aside { break-inside: avoid; break-after: avoid; padding: 3mm; border: 1px solid #666; margin: 0 0 4mm; }
  aside h3 { font-size: 10pt; margin-bottom: 2mm; }
  .prompt { display: grid; grid-template-columns: min-content 1fr; gap: 1.5mm; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; }
  .short-result b { display: inline-block; min-width: 5mm; }
  .explain { margin-top: 2mm; }
  ol { list-style: none; padding: 0; margin: 2mm 0 0 3mm; }
  li { display: grid; grid-template-columns: min-content 1fr; gap: 1.5mm; margin: 0.4mm 0; }
  table { border-collapse: collapse; margin: 2mm auto; max-width: 100%; width: 100%; table-layout: fixed; overflow-wrap: anywhere; font-size: 8.5pt; }
  td,th { border: 1px solid #777; text-align: left; padding: 0.8mm 1mm; }
  img { display: block; max-width: 100%; max-height: 90mm; margin: 3mm auto; object-fit: contain; }
  small { white-space: nowrap; }
  code { font: 8.5pt/1.4 monospace; }
  pre { font: inherit; padding: 2mm; border: 1px solid #aaa; white-space: pre-wrap; overflow-wrap: anywhere; }
  .answer-space { border-bottom: 1px solid #999; height: 7mm; margin: 1mm 0 2mm 4mm; }
  .answer-space.long { height: 19mm; border: 1px solid #999; margin-top: 3mm; }
</style></head><body>
${type === "question" ? `<section class="cover"><p>QuestionBank 모의고사</p><h1>${escapeText(exam.title)}</h1><p class="subject">${escapeText(exam.subject)} 영역</p><p class="fields">성명 __________ 수험번호 __________</p><div class="description"><b>유의 사항</b><p>시험지의 문항 수를 확인하고 지시에 따라 답안을 작성하세요.</p><p>${exam.questions.length}문항 · ${exam.settings.durationMinutes ? exam.settings.durationMinutes + "분" : "시간 제한 없음"}</p>${exam.description ? `<div class="text">${richText(exam.description)}</div>` : ""}</div></section>` : ""}
<header><h2>${escapeText(exam.subject)} 영역</h2><p>${escapeText(exam.title)} · ${suffix}</p></header>
<main class="columns">${sections}</main></body></html>`;
}

const cacheLimit = 8;
const cacheByteLimit = 16 * 1024 * 1024;
const renderedPdfs = new Map();
const runningRenders = new Map();
let cachedBytes = 0;

function cachePdf(key, bytes) {
  if (bytes.length > cacheByteLimit) return;
  while (renderedPdfs.size >= cacheLimit || cachedBytes + bytes.length > cacheByteLimit) {
    const [oldestKey, oldestBytes] = renderedPdfs.entries().next().value;
    cachedBytes -= oldestBytes.length;
    renderedPdfs.delete(oldestKey);
  }
  renderedPdfs.set(key, bytes);
  cachedBytes += bytes.length;
}

export async function examPdf(exam, type) {
  const html = examHtml(exam, type);
  const key = createHash("sha256").update(html).digest("base64url");
  const cached = renderedPdfs.get(key);
  if (cached) {
    renderedPdfs.delete(key);
    renderedPdfs.set(key, cached);
    return cached;
  }
  const running = runningRenders.get(key);
  if (running) return running;
  if (runningRenders.size >= 3) throw new Error("PDF rendering limit reached");

  const render = renderPdf(html).then((bytes) => {
    cachePdf(key, bytes);
    return bytes;
  }).finally(() => runningRenders.delete(key));
  runningRenders.set(key, render);
  return render;
}

async function renderPdf(html) {
  let directory;
  let browser;
  try {
    directory = await mkdtemp(path.join(tmpdir(), "qbank-pdf-"));
    browser = await chromium.launch({
      executablePath: process.env.QB_CHROMIUM_PATH ?? "/usr/bin/chromium",
      headless: true,
      timeout: 12000,
      args: ["--disable-dev-shm-usage", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
      env: { PATH: process.env.PATH, LANG: "C.UTF-8", XDG_CACHE_HOME: directory, XDG_CONFIG_HOME: directory, XDG_RUNTIME_DIR: directory },
    });
    const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block", offline: true });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    await page.setContent(html, { timeout: 10000 });
    return await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 10000 });
  } finally {
    try {
      await browser?.close();
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
}
