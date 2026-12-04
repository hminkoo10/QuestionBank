import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { codeBlockInfo, codeLines } from "./code-highlight.js";
import { CHOICE_MARKS, choiceColumns, isBlock, parseExamMarkup } from "./exam-markup.js";
import { renderExamMath } from "./exam-math.js";
import { graphSvg } from "./exam-graph.js";

// Exam papers laid out like the Korean CSAT (수능): a masthead on the first page, two justified
// columns split by a rule that runs the full height of every page, a running header and
// "page / pages" at the foot. Lines that end with a word that just misses are tightened so
// the word fits; other lines are spread to the column edge.

const periods = { 국어: 1, 수학: 2, 영어: 3, 사회: 4, 과학: 4 };
const imagePattern = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
}

// A CSS string for page margin boxes. Anything beyond letters and plain punctuation is hex-escaped,
// so text such as "</style>" cannot leave the stylesheet.
function cssString(value) {
  return "\"" + [...String(value)].map((char) => /[\p{L}\p{N} .,()·_-]/u.test(char) ? char : "\\" + char.codePointAt(0).toString(16) + " ").join("") + "\"";
}

// KaTeX writes \underline as <munder> with a stretchy ‾, which Chromium prints as a stub; draw it as a border instead.
function mathHtml(value, display) {
  let html = renderExamMath(value, { display, output: "mathml", throwOnError: false, maxExpand: 100 });
  const underline = /<munder accentunder="true">((?:(?!<munder)[\s\S])*?)<mo stretchy="true">‾<\/mo><\/munder>/g;
  for (let previous; previous !== html;) {
    previous = html;
    html = html.replace(underline, "<mrow class=\"math-underline\">$1</mrow>");
  }
  return html;
}

// The screen's code face (JetBrains Mono), embedded so printed code looks the same; the papers allow
// no other loads. Korean in code falls back to Noto Sans Mono CJK. Read once, only for papers with code.
let codeFontFace;
function codeFontCss() {
  if (codeFontFace === undefined) {
    try {
      const file = path.join(process.cwd(), "node_modules", "@fontsource-variable", "jetbrains-mono", "files", "jetbrains-mono-latin-wght-normal.woff2");
      codeFontFace = `@font-face { font-family: "QB Code"; font-style: normal; font-weight: 100 800; src: url(data:font/woff2;base64,${readFileSync(file).toString("base64")}) format("woff2"); `
        + "unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }";
    } catch {
      codeFontFace = "";
    }
  }
  return codeFontFace;
}

// A fence with a language prints as a code window: a tab with the language or file name, line numbers
// and print colours (VS Code Light). ```출력 prints as a terminal window; a bare fence as a plain box.
function codeHtml(token) {
  const block = codeBlockInfo(token.info);
  if (block.kind === "plain") return "<pre><code>" + escapeText(token.value) + "</code></pre>";
  const head = ` data-label="${escapeText(block.label)}"`;
  if (block.kind === "terminal") return `<pre class="code terminal"${head}><code>${escapeText(token.value)}</code></pre>`;
  const lines = codeLines(token.value, block.language);
  const language = block.languageName ? ` data-language="${escapeText(block.languageName)}"` : "";
  return `<pre class="code editor"${head}${language} style="--digits: ${String(lines.length).length}"><code>`
    + lines.map((line) => `<span class="line">${line}</span>`).join("<span class=\"break\">\n</span>") + "</code></pre>";
}

function markupHtml(tokens) {
  return tokens.map((token) => {
    switch (token.type) {
      case "pre": return codeHtml(token);
      case "box": return `<div class="box${token.label ? "" : " plain"}">${token.label ? `<span class="box-label">&lt;${escapeText(token.label)}&gt;</span>` : ""}<div class="fit">${markupHtml(token.children)}</div></div>`;
      case "region": return `<div class="region" data-label="[${escapeText(token.label)}]"><div class="fit">${markupHtml(token.children)}</div></div>`;
      case "align": return `<div class="align-${token.align}">${markupHtml(token.children)}</div>`;
      case "graph": return `<div class="graph">${graphSvg(token.source)}</div>`;
      case "inlinebox": return `<span class="ibox${token.blank ? " blank" : ""}">${markupHtml(token.children)}</span>`;
      case "dots": return `<em class="dots">${markupHtml(token.children)}</em>`;
      case "math": return mathHtml(token.value, token.display);
      case "code": return "<code>" + escapeText(token.value) + "</code>";
      case "underline": return "<u>" + markupHtml(token.children) + "</u>";
      case "bold": return "<strong>" + markupHtml(token.children) + "</strong>";
      default: return escapeText(token.value);
    }
  }).join("");
}

// Mostly-Latin text (an English passage) spreads lines between words; Korean spreads between letters.
function textBlock(value, className = "") {
  const text = String(value ?? "");
  const latin = (text.match(/[A-Za-z]/g) ?? []).length > (text.match(/[가-힣]/g) ?? []).length ? " latin" : "";
  return `<div class="text fit${latin}${className ? " " + className : ""}">${markupHtml(parseExamMarkup(text))}</div>`;
}

function choicesHtml(question) {
  if (!question.choices.length || question.inlineChoices) return "";
  const columns = choiceColumns(question.choices);
  return `<ol class="choices" style="--columns: ${columns}">${question.choices.map((choice, index) =>
    `<li><span class="mark">${CHOICE_MARKS[index]}</span>${textBlock(choice)}</li>`).join("")}</ol>`;
}

function points(question) {
  return ` <span class="points">[${question.points}점]</span>`;
}

// The score follows the question sentence, ahead of any <보기> box or block under it.
function promptHtml(question) {
  const tokens = parseExamMarkup(question.prompt);
  const block = tokens.findIndex((token) => isBlock(token) || token.display);
  const split = block > 0 ? block : tokens.length;
  return markupHtml(tokens.slice(0, split)) + points(question) + markupHtml(tokens.slice(split));
}

function rangeLabel(numbers) {
  const contiguous = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  if (numbers.length === 1) return `[${numbers[0]}]`;
  return contiguous ? `[${numbers[0]}~${numbers.at(-1)}]` : `[${numbers.join(", ")}]`;
}

function questionSections(exam) {
  const passages = new Map(exam.passages.map((passage) => [passage.id, passage]));
  const numbersByPassage = new Map();
  exam.questions.forEach((question, index) => {
    if (!passages.has(question.passageId)) return;
    if (!numbersByPassage.has(question.passageId)) numbersByPassage.set(question.passageId, []);
    numbersByPassage.get(question.passageId).push(index + 1);
  });
  const rendered = new Set();
  return exam.questions.map((question, index) => {
    const passage = passages.get(question.passageId);
    let passageHtml = "";
    if (passage && !rendered.has(passage.id)) {
      rendered.add(passage.id);
      passageHtml = `<section class="passage"><p class="instruction">${rangeLabel(numbersByPassage.get(passage.id))} 다음 글을 읽고 물음에 답하시오.</p>`
        + (passage.title ? `<p class="passage-title">${escapeText(passage.title)}</p>` : "")
        + textBlock(passage.content) + "</section>";
    }
    const image = question.imageUrl && imagePattern.test(question.imageUrl) ? `<img src="${escapeText(question.imageUrl)}" alt="문항 그림">` : "";
    const table = question.table?.length
      ? `<table>${question.table.map((row, rowIndex) => `<tr>${row.map((cell) => {
          const tag = rowIndex ? "td" : "th";
          return `<${tag}>${markupHtml(parseExamMarkup(cell))}</${tag}>`;
        }).join("")}</tr>`).join("")}</table>`
      : "";
    const answer = ["single", "multiple"].includes(question.type) ? choicesHtml(question)
      : `<div class="answer-space${question.type === "essay" || question.type === "code" ? " long" : ""}"></div>`;
    return `${passageHtml}<article class="question"><div class="prompt"><b class="number">${index + 1}.</b>`
      + `<div class="text fit">${promptHtml(question)}</div></div>`
      + `<div class="body">${question.passage ? textBlock(question.passage, "own-passage") : ""}${image}${table}${answer}</div></article>`;
  }).join("") + "<aside class=\"check\"><b>※ 확인 사항</b><p>◦ 답안지의 해당란에 필요한 내용을 정확히 기입(표기)했는지 확인하시오.</p></aside>";
}

function answerLabel(question) {
  const correct = question.correct ?? [];
  if (!correct.length && question.type === "code") return "코드 평가";
  if (!correct.length) return "교사 채점";
  // A single-choice question with several accepted answers (중복 정답), like a short answer's alternatives, reads "② 또는 ④".
  const joiner = question.type === "multiple" ? ", " : " 또는 ";
  return correct.map((answer) => Number.isInteger(answer) ? CHOICE_MARKS[answer] : escapeText(answer)).join(joiner);
}

function answerTable(exam) {
  const groups = exam.questions.some((question) => !["single", "multiple"].includes(question.type)) ? 3 : 4;
  const rows = Math.ceil(exam.questions.length / groups);
  const header = "<tr>" + "<th>문항</th><th>정답</th><th>배점</th>".repeat(groups) + "</tr>";
  const body = Array.from({ length: rows }, (_, row) => "<tr>" + Array.from({ length: groups }, (_, group) => {
    const index = group * rows + row;
    const question = exam.questions[index];
    return question ? `<td class="no">${index + 1}</td><td class="key">${answerLabel(question)}</td><td class="pt">${question.points}</td>` : "<td></td><td></td><td></td>";
  }).join("") + "</tr>").join("");
  const total = exam.questions.reduce((sum, question) => sum + question.points, 0);
  return `<table class="answer-table">${header}${body}</table><p class="answer-total">총 ${exam.questions.length}문항 · ${Math.round(total * 100) / 100}점</p>`;
}

function explanationSections(exam) {
  return exam.questions.map((question, index) => `<article class="question explained"><p class="explain-head"><b class="number">${index + 1}.</b> <span class="key">정답 ${answerLabel(question)}</span>${points(question)}</p>`
    + (question.explanation ? textBlock(question.explanation, "explain") : "") + "</article>").join("");
}

export function examHtml(exam, type) {
  const suffix = { question: "문제지", answer: "정답표", explanation: "해설지" }[type];
  const area = (exam.subjectLabel || exam.subject) + " 영역";
  const period = type === "question" ? periods[exam.subject] : null;
  const total = Math.round(exam.questions.reduce((sum, question) => sum + question.points, 0) * 100) / 100;
  const facts = [`${exam.questions.length}문항`, exam.settings?.durationMinutes ? exam.settings.durationMinutes + "분" : null, `${total}점`].filter(Boolean).join(" · ");
  const running = type === "question" ? area : `${area} ${suffix}`;
  const examinee = type === "question"
    ? `<div class="examinee"><span>성명</span><span class="name-box"></span><span>수험 번호</span><span class="digits">${"<i></i>".repeat(8)}</span></div>`
    : "";
  const body = type === "question" ? `<main class="columns">${questionSections(exam)}</main>`
    : type === "answer" ? `<main class="answers">${answerTable(exam)}</main>`
    : `<main class="columns">${explanationSections(exam)}</main>`;

  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>${escapeText(exam.title)} ${suffix}</title>
<style>
  ${body.includes("<code") ? codeFontCss() : ""}
  @page {
    size: A4;
    margin: 21mm 14mm 17mm;
    @top-left { content: ""; border-bottom: 1.1pt solid #111; }
    @top-center { content: ${cssString(running)}; font: 700 12.5pt "Noto Sans CJK KR", sans-serif; letter-spacing: .12em; vertical-align: bottom; padding-bottom: 3mm; border-bottom: 1.1pt solid #111; }
    @top-right { content: ""; border-bottom: 1.1pt solid #111; }
    @bottom-center { content: counter(page) " / " counter(pages); font: 500 8.5pt "Noto Sans CJK KR", sans-serif; letter-spacing: .08em; vertical-align: top; padding-top: 4.5mm; }
  }
  @page :first { @top-left { content: none; border: 0; } @top-center { content: none; border: 0; } @top-right { content: none; border: 0; } }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { width: 182mm; margin: 0; color: #111; font: 10pt/1.62 "Noto Serif CJK KR", serif; font-kerning: normal; }
  h1, h2, p { margin: 0; }
  b, strong, .number, .instruction, th { font-family: "Noto Sans CJK KR", sans-serif; }
  strong { font-weight: 700; }

  /* The centre line repeats on every page, the last one included, and meets the running header's rule.
     The first page's masthead sits on top of it. */
  .frame { position: fixed; top: 0; bottom: 0; left: 50%; border-left: .55pt solid #111; z-index: 0; }
  .type-answer .frame { display: none; }

  .masthead { position: relative; z-index: 1; background: #fff; }
  .kicker { text-align: center; font: 500 9pt "Noto Sans CJK KR", sans-serif; letter-spacing: .14em; color: #222; }
  .title-row { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; margin: 2.4mm 0 3mm; }
  .period { justify-self: start; padding: .9mm 3.2mm; border: 1.1pt solid #111; border-radius: 1.6mm; font: 700 10.5pt "Noto Sans CJK KR", sans-serif; letter-spacing: .08em; }
  .period:empty { visibility: hidden; }
  h1 { font: 800 25pt/1.15 "Noto Sans CJK KR", sans-serif; letter-spacing: .32em; text-indent: .32em; }
  .facts { justify-self: end; font: 500 8.5pt "Noto Sans CJK KR", sans-serif; color: #333; }
  .examinee { display: flex; align-items: center; gap: 2.4mm; font: 600 9pt "Noto Sans CJK KR", sans-serif; }
  .name-box { width: 38mm; height: 7mm; border: .8pt solid #111; margin-right: auto; }
  .digits { display: flex; }
  .digits i { width: 6mm; height: 7mm; border: .8pt solid #111; margin-left: -.8pt; }
  .masthead::after { content: ""; display: block; margin-top: 3mm; border-top: 2.2pt solid #111; border-bottom: .6pt solid #111; height: .9mm; }
  .exam-note { margin-top: 2.5mm; font-size: 9pt; color: #222; }

  .columns { column-count: 2; column-gap: 9mm; column-fill: auto; padding-top: 2.6mm; box-decoration-break: clone; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; word-break: keep-all; text-align: justify; text-justify: inter-character; }
  .text.latin { text-justify: inter-word; word-break: normal; }
  u { text-decoration: underline; text-decoration-thickness: .075em; text-underline-offset: .2em; text-decoration-skip-ink: none; }
  .math-underline { border-bottom: .07em solid currentColor; padding-bottom: .06em; }

  .passage { margin: 0 0 4.5mm; }
  .instruction { margin-bottom: 1.6mm; font-size: 9.6pt; font-weight: 700; }
  .passage-title { margin-bottom: 1mm; font-weight: 700; text-align: center; }
  .question { break-inside: avoid; margin: 0 0 7mm; }
  .prompt { display: grid; grid-template-columns: auto 1fr; column-gap: 1.6mm; }
  .number { font-weight: 800; }
  .points { white-space: nowrap; }
  .body { padding-left: 4.4mm; }
  .own-passage { margin: 2.2mm 0 1mm; }
  .choices { list-style: none; padding: 0; margin: 1.8mm 0 0; display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); gap: .5mm 2mm; }
  .choices li { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 1.2mm; align-items: baseline; }
  .box { position: relative; margin: 3.6mm 0 1.6mm; padding: 3.4mm 3mm 2.2mm; border: .7pt solid #111; white-space: normal; }
  .box > .fit { white-space: pre-wrap; }
  .box.plain { margin-top: 2.2mm; padding-top: 2.2mm; }
  .region { position: relative; margin: 1.4mm 8.6mm 1.4mm 0; padding-right: 2.4mm; }
  .region::before { content: ""; position: absolute; top: .9mm; bottom: .9mm; right: 0; width: 1.3mm; border: .7pt solid #111; border-left: 0; }
  .region::after { content: attr(data-label); position: absolute; top: 50%; right: -8.2mm; transform: translateY(-50%); font: 600 9pt/1 "Noto Sans CJK KR", sans-serif; white-space: nowrap; }
  .align-center { text-align: center; text-align-last: center; }
  .align-right { text-align: right; text-align-last: right; }
  .ibox { margin: 0 .2mm; padding: 0 .6mm; border: .6pt solid #111; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  .ibox.blank { display: inline-block; min-width: 9mm; line-height: 1.3; vertical-align: -.4mm; }
  .dots { font-style: normal; -webkit-text-emphasis: filled dot; text-emphasis: filled dot; -webkit-text-emphasis-position: over right; text-emphasis-position: over right; }
  .box-label { position: absolute; top: 0; left: 50%; transform: translate(-50%, -55%); padding: 0 2mm; background: #fff; font: 600 9pt "Noto Sans CJK KR", sans-serif; letter-spacing: .4em; text-indent: .4em; line-height: 1.3; }
  table { border-collapse: collapse; margin: 2mm auto; width: 100%; table-layout: fixed; overflow-wrap: anywhere; font-size: 8.8pt; }
  td, th { border: .6pt solid #333; padding: .9mm 1.2mm; text-align: center; vertical-align: middle; }
  th { font-weight: 600; background: #f1f1f1; }
  img { display: block; max-width: 100%; max-height: 88mm; margin: 2.5mm auto; object-fit: contain; }
  .graph { margin: 2.2mm 0 1.6mm; text-align: center; line-height: 1; white-space: normal; }
  .graph > svg { display: inline-block; max-width: 100%; height: auto; color: #111; }
  code { font: 8.4pt/1.4 "QB Code", "Noto Sans Mono CJK KR", monospace; font-variant-ligatures: none; letter-spacing: 0; }
  pre { margin: 1.6mm 0; padding: 1.4mm 2.6mm; border: .6pt solid #9a9a9a; border-radius: 1.2mm; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; word-break: normal; letter-spacing: 0; font: 8.2pt/1.55 "QB Code", "Noto Sans Mono CJK KR", monospace; font-variant-ligatures: none; }
  pre > code { font: inherit; }
  pre.code { position: relative; margin: 2.6mm 0; padding: 0; border: .6pt solid #9a9a9a; border-radius: 1.2mm; overflow: hidden; background: #f3f3f3; color: #1f1f1f; text-align: left; text-align-last: auto; word-break: normal; letter-spacing: 0; font: 8.2pt/1.55 "QB Code", "Noto Sans Mono CJK KR", monospace; font-variant-ligatures: none; tab-size: 4; break-inside: avoid; }
  .choices pre.code { margin: 0; }
  .choices pre.code:not([data-language])::before { display: none; }
  .choices pre.code:not([data-language]) > code { border-top: 0; }
  pre.code::before { content: attr(data-label); display: block; width: fit-content; max-width: 100%; padding: .55mm 3mm .6mm; border-top: .9pt solid #005fb8; border-right: .5pt solid #c8c8c8; background: #fff; color: #1f1f1f; font: 600 7.4pt/1.35 "Noto Sans CJK KR", sans-serif; white-space: nowrap; }
  pre.code[data-language]::after { content: attr(data-language); position: absolute; top: .75mm; right: 2.6mm; color: #6e6e6e; font: 500 6.8pt/1.35 "Noto Sans CJK KR", sans-serif; }
  pre.code > code { display: block; padding: 1.3mm 2.6mm 1.5mm 0; border-top: .5pt solid #c8c8c8; background: #fff; font: inherit; }
  pre.code.editor > code { counter-reset: line; }
  pre.code .line { display: block; position: relative; min-height: 1lh; padding-left: calc(var(--digits, 1) * 1ch + 4.4mm); }
  pre.code .line::before { counter-increment: line; content: counter(line); position: absolute; left: 0; width: calc(var(--digits, 1) * 1ch + 2.2mm); text-align: right; color: #8b8b8b; }
  pre.code .break { display: none; }
  pre.code.terminal > code { padding-left: 2.6mm; background: #f7f7f7; }
  pre.code .hljs-keyword, pre.code .hljs-literal, pre.code .hljs-variable.language_, pre.code .hljs-tag, pre.code .hljs-name, pre.code .hljs-selector-tag { color: #0000ff; }
  pre.code .hljs-keyword.hljs-control, pre.code .hljs-meta, pre.code .hljs-meta .hljs-keyword { color: #af00db; }
  pre.code .hljs-string, pre.code .hljs-meta .hljs-string { color: #a31515; }
  pre.code .hljs-number { color: #098658; }
  pre.code .hljs-comment, pre.code .hljs-quote { color: #008000; }
  pre.code .hljs-title, pre.code .hljs-built_in, pre.code .hljs-section { color: #795e26; }
  pre.code .hljs-title.class_, pre.code .hljs-type { color: #267f99; }
  pre.code .hljs-params, pre.code .hljs-variable, pre.code .hljs-attr, pre.code .hljs-attribute, pre.code .hljs-property, pre.code .hljs-subst { color: #001080; }
  pre.code .hljs-char.escape_, pre.code .hljs-regexp, pre.code .hljs-selector-class, pre.code .hljs-selector-id { color: #ee0000; }
  .answer-space { border-bottom: .6pt solid #888; height: 8mm; margin: 1.6mm 0 0; }
  .answer-space.long { height: 26mm; border: .6pt solid #888; }
  .subject-math .question { margin-bottom: 15mm; }
  .check { break-inside: avoid; margin-top: 6mm; padding: 2.4mm 3mm; border: .9pt solid #111; font-size: 9pt; }
  .check b { display: block; margin-bottom: .6mm; }

  .answers { padding-top: 2mm; }
  .answer-table { font-size: 9.6pt; }
  .answer-table th { height: 8mm; }
  .answer-table td { height: 8.4mm; }
  .answer-table td.no { font-weight: 700; font-family: "Noto Sans CJK KR", sans-serif; }
  .answer-table td.key { font-size: 11pt; }
  .answer-table tr > :nth-child(3n):not(:last-child) { border-right-width: 1.6pt; }
  .answer-total { margin-top: 3mm; text-align: right; font: 500 9pt "Noto Sans CJK KR", sans-serif; }
  .explained { margin-bottom: 6mm; }
  .explain-head { margin-bottom: 1.2mm; }
  .explain-head .key { font-family: "Noto Sans CJK KR", sans-serif; font-weight: 600; }
</style></head><body class="type-${type}${exam.subject === "수학" ? " subject-math" : ""}">
<div class="frame" aria-hidden="true"></div>
<header class="masthead">
  <p class="kicker">${escapeText(exam.title)} ${suffix}</p>
  <div class="title-row"><p class="period">${period ? `제 ${period} 교시` : ""}</p><h1>${escapeText(area)}</h1><p class="facts">${facts}</p></div>
  ${examinee}
  ${type === "question" && exam.description ? textBlock(exam.description, "exam-note") : ""}
</header>
${body}
</body></html>`;
}

// Runs inside the page before printing. Each line that is followed by a word that just misses
// gets its letters tightened (at most `squeeze` em per letter) so the word joins it; every other
// line is left to CSS justification, which spreads it to the column edge.
async function fitLines(squeeze) {
  await document.fonts.ready;
  // Inside CSS columns every tightened line makes the browser lay out the whole paper again, which
  // took over 15 seconds for a 30-question exam. While fitting, each column flow is laid out as one
  // plain column of the same width instead: every line breaks exactly where it does in print, and
  // a change re-lays out only its own paragraph. The columns come back before the PDF is printed.
  const flows = [...document.querySelectorAll(".columns")].map((flow) => {
    const style = getComputedStyle(flow);
    const count = parseInt(style.columnCount, 10) || 1;
    const gap = parseFloat(style.columnGap) || 0;
    const inner = flow.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const saved = flow.getAttribute("style");
    flow.style.columns = "auto";
    flow.style.boxSizing = "content-box";
    flow.style.width = (inner - gap * (count - 1)) / count + "px";
    return () => saved == null ? flow.removeAttribute("style") : flow.setAttribute("style", saved);
  });
  try {
    fitBlocks();
  } finally {
    for (const restore of flows) restore();
  }

  // Declared inside: page.evaluate sends only this one function to the page.
  function fitBlocks() {
    const skip = "math, pre, code, svg, .box-label";
    for (const block of document.querySelectorAll(".fit")) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement.closest(skip) && node.parentElement.closest(".fit") === block && node.data.trim()) texts.push(node);
      }
      for (const node of texts) {
        const fragment = document.createDocumentFragment();
        for (const part of node.data.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) fragment.append(part);
          else {
            const word = document.createElement("span");
            word.className = "w";
            word.textContent = part;
            fragment.append(word);
          }
        }
        node.replaceWith(fragment);
      }
      const words = [...block.querySelectorAll(".w")].filter((word) => word.closest(".fit") === block);
      if (words.length < 2) continue;

      const style = getComputedStyle(block);
      const limit = squeeze * parseFloat(style.fontSize);
      const probe = document.createElement("span");
      probe.style.whiteSpace = "pre";
      probe.textContent = " ";
      block.append(probe);
      const space = probe.getBoundingClientRect().width;
      probe.remove();
      block.style.textAlign = "left";
      const edge = () => {
        const box = block.getBoundingClientRect();
        return box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      };
      const lineOf = (word) => word.getClientRects()[0]?.top ?? NaN;
      const sameLine = (word, top) => Math.abs(lineOf(word) - top) < 1;

      let first = 0;
      while (first < words.length) {
        const top = lineOf(words[first]);
        let last = first;
        while (last + 1 < words.length && sameLine(words[last + 1], top)) last++;
        const next = words[last + 1];
        if (!next) break;
        const between = document.createRange();
        between.setStartAfter(words[last]);
        between.setEndBefore(next);
        const gap = between.cloneContents();
        const plainGap = !gap.textContent.includes("\n") && !gap.querySelector?.("math, br, div, pre, img, table") && next.getClientRects().length === 1;
        if (plainGap) {
          const overflow = words[last].getBoundingClientRect().right + space + next.getBoundingClientRect().width - edge();
          const line = words.slice(first, last + 2);
          const letters = line.reduce((count, word) => count + word.textContent.length, 0);
          if (overflow > 0 && overflow + 0.5 <= limit * letters) {
            const spacing = -((overflow + 0.5) / letters);
            for (const word of line) word.style.letterSpacing = spacing + "px";
            if (!sameLine(next, top)) for (const word of line) word.style.letterSpacing = "";
          }
        }
        let following = first;
        while (following < words.length && sameLine(words[following], top)) following++;
        first = Math.max(following, first + 1);
      }
      block.style.textAlign = "";
    }
  }
}

const cacheLimit = 8;
const cacheByteLimit = 16 * 1024 * 1024;
const renderedPdfs = new Map();
const runningRenders = new Map();
const waitingRenders = [];
let activeRenders = 0;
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

  const render = renderWhenReady(html).then((bytes) => {
    cachePdf(key, bytes);
    return bytes;
  }).finally(() => runningRenders.delete(key));
  runningRenders.set(key, render);
  return render;
}

async function renderWhenReady(html, render = renderPdf) {
  if (activeRenders >= 3) await new Promise(resolve => waitingRenders.push(resolve));
  else activeRenders++;
  try {
    return await render(html);
  } finally {
    const next = waitingRenders.shift();
    if (next) next();
    else activeRenders--;
  }
}

// A graph (```그래프) drawn as a PNG, for the MCP tool that lets an AI check what it wrote.
export async function graphPng(svg) {
  const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff;color:#111}div{display:inline-block;padding:12px;font:16px "Noto Serif CJK KR",serif}</style><div>${svg}</div>`;
  return renderWhenReady(html, (markup) => withPage(markup, { deviceScaleFactor: 2 }, (page) => page.locator("div").first().screenshot({ type: "png", timeout: 10000 })));
}

function renderPdf(html) {
  return withPage(html, { media: "print" }, async (page) => {
    await page.evaluate(fitLines, 0.075);
    return await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 10000 });
  });
}

// Opens `html` in a fresh, offline browser with page scripts off, runs `use` on the page and closes it.
async function withPage(html, { media, ...contextOptions }, use) {
  let directory;
  let browser;
  try {
    directory = await mkdtemp(path.join(tmpdir(), "qbank-pdf-"));
    browser = await chromium.launch({
      executablePath: process.env.QB_CHROMIUM_PATH ?? "/usr/bin/chromium",
      headless: true,
      // The first start after a deploy or a long idle reads the whole browser from a cold disk and
      // can pass 12 seconds; later starts take about one. nginx waits 120 seconds for the response.
      timeout: 30000,
      args: ["--disable-dev-shm-usage", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
      // HOME too: the browser's launcher script writes under it and fails on "/" when it is unset.
      env: { PATH: process.env.PATH, LANG: "C.UTF-8", HOME: directory, XDG_CACHE_HOME: directory, XDG_CONFIG_HOME: directory, XDG_RUNTIME_DIR: directory },
    });
    // Page scripts stay off; the PDF's line fitting runs through the automation channel only.
    const context = await browser.newContext({ ...contextOptions, javaScriptEnabled: false, serviceWorkers: "block", offline: true });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    if (media) await page.emulateMedia({ media });
    await page.setContent(html, { timeout: 10000 });
    return await use(page);
  } finally {
    try {
      await browser?.close();
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
}
