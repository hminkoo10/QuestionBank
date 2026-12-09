import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { codeBlockInfo, codeLines } from "./code-highlight.js";
import { HttpError } from "./db.js";
import { DEFAULT_APPROVALS, PAPER_STYLES } from "./exam-modes.js";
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
  return mathAlphabets(html);
}

// Chromium sets MathML's mathvariant only to "normal", so \mathbb{R}, \mathbf{v}, \mathcal{L} and
// \boldsymbol{\alpha} printed as plain letters. Their letters become the Unicode math alphabets
// instead (ℝ, 𝐯, ℒ, 𝜶), which the math face has; text in \textbf{} is made bold.
const greekOrder = [..."ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡϴΣΤΥΦΧΨΩ∇αβγδεζηθικλμνξοπρςστυφχψω∂ϵϑϰϕϱϖ"];
// [Latin A, Greek Α, digit 0] of each alphabet, where it has them.
const alphabets = {
  bold: [0x1d400, 0x1d6a8, 0x1d7ce],
  italic: [0x1d434, 0x1d6e2, 0],
  "bold-italic": [0x1d468, 0x1d71c, 0],
  script: [0x1d49c, 0, 0],
  "bold-script": [0x1d4d0, 0, 0],
  fraktur: [0x1d504, 0, 0],
  "bold-fraktur": [0x1d56c, 0, 0],
  "double-struck": [0x1d538, 0, 0x1d7d8],
  "sans-serif": [0x1d5a0, 0, 0x1d7e2],
  "bold-sans-serif": [0x1d5d4, 0x1d756, 0x1d7ec],
  "sans-serif-italic": [0x1d608, 0, 0],
  "sans-serif-bold-italic": [0x1d63c, 0x1d790, 0],
  monospace: [0x1d670, 0, 0x1d7f6],
};
// Letters an alphabet leaves out because Unicode had them before (ℎ, ℬ, ℝ, …).
const letterlike = {
  italic: { h: "ℎ" },
  script: { B: "ℬ", E: "ℰ", F: "ℱ", H: "ℋ", I: "ℐ", L: "ℒ", M: "ℳ", R: "ℛ", e: "ℯ", g: "ℊ", o: "ℴ" },
  fraktur: { C: "ℭ", H: "ℌ", I: "ℑ", R: "ℜ", Z: "ℨ" },
  "double-struck": { C: "ℂ", H: "ℍ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ" },
};
function mathLetter(char, variant) {
  if (letterlike[variant]?.[char]) return letterlike[variant][char];
  const [latin, greek, digit] = alphabets[variant];
  const code = char.codePointAt(0);
  if (latin && code >= 65 && code <= 90) return String.fromCodePoint(latin + code - 65);
  if (latin && code >= 97 && code <= 122) return String.fromCodePoint(latin + 26 + code - 97);
  if (digit && code >= 48 && code <= 57) return String.fromCodePoint(digit + code - 48);
  const at = greekOrder.indexOf(char);
  return greek && at >= 0 ? String.fromCodePoint(greek + at) : char;
}
const styledMath = /<(mi|mn|mo|mtext)([^>]*?) mathvariant="([a-z-]+)"([^>]*)>([^<]*)<\/\1>/g;
export function mathAlphabets(html) {
  return html.replace(styledMath, (whole, tag, before, variant, after, text) => {
    if (!alphabets[variant]) return whole;
    // Text stays text (only weight and slant change); character references are left whole.
    const mapped = tag === "mtext" ? text : text.replace(/&#?\w+;|[\s\S]/gu, (char) => char.length > 1 ? char : mathLetter(char, variant));
    const plain = [...mapped.replace(/&#?\w+;|\s/g, "")].some((char) => /[\p{L}\p{N}]/u.test(char) && !/[\u2100-\u214f\u{1d400}-\u{1d7ff}]/u.test(char));
    const style = plain ? [variant.includes("bold") && "font-weight: bold", variant.includes("italic") && "font-style: italic"].filter(Boolean).join("; ") : "";
    return `<${tag}${before}${tag === "mi" ? ' mathvariant="normal"' : ""}${after}${style ? ` style="${style}"` : ""}>${mapped}</${tag}>`;
  });
}

// Faces embedded in the paper, which allows no other loads; each is read once, only for papers that use it.
const fontFaces = new Map();
function embeddedFont(family, file, descriptors) {
  if (!fontFaces.has(family)) {
    try {
      const data = readFileSync(path.join(process.cwd(), "node_modules", ...file)).toString("base64");
      fontFaces.set(family, `@font-face { font-family: "${family}"; font-style: normal; src: url(data:font/woff2;base64,${data}) format("woff2"); ${descriptors} }`);
    } catch {
      fontFaces.set(family, "");
    }
  }
  return fontFaces.get(family);
}

// The screen's code face (JetBrains Mono), so printed code looks the same. Korean in code falls back to Noto Sans Mono CJK.
const codeFontCss = () => embeddedFont("QB Code", ["@fontsource-variable", "jetbrains-mono", "files", "jetbrains-mono-latin-wght-normal.woff2"],
  "font-weight: 100 800; unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;");

// A math face (STIX Two Math, with an OpenType MATH table) for formulas: the server has only the Noto CJK
// fonts, which lack the mathematical italic letters MathML sets variables in, so α, β and θ printed as
// empty boxes and roots and sums were built from whatever font came first. The file is the whole font;
// Hangul in \text{} falls back to the paper's serif.
const stixTwoMath = ["@fontsource", "stix-two-math", "files", "stix-two-math-latin-400-normal.woff2"];
const mathFontCss = () => embeddedFont("QB Math", stixTwoMath, "font-weight: 400;");

// The same face for text, first in every list but only for the characters STIX Two Math has and the
// Noto CJK fonts (serif and sans, regular and bold) do not, worked out from the fonts' character maps:
// ϕ ϑ ϵ, ≒ ∼ ∛ ∘, ℝ ℕ, math letters, accented Latin. Whatever the Korean fonts set keeps its look.
// It comes first because Chromium does not go back to a face that loads late behind a font that is
// there: put last, it left SVG text (a graph's names) with empty boxes.
const symbolRange = `
  U+104-10F, U+114-119, U+11C-127, U+12C-142, U+145-146, U+149-14B, U+150-151, U+154-167, U+16E-190, U+195-19E,
  U+1A5-1AD, U+1B5-1C3, U+1DE-1F0, U+1FA-250, U+252-260, U+262-2BA, U+2BC-2C6, U+2C8, U+2CC-2D8, U+2DA-2E9,
  U+2EC-2F7, U+302-303, U+305-306, U+308-30B, U+30D-390, U+3AA-3B0, U+3CA-400, U+402-40F, U+450, U+452-491,
  U+1D00-1E3D, U+1E40-1E9F, U+2000-2001, U+2004-200D, U+2017, U+201B, U+201F, U+202F, U+2031, U+2034,
  U+2036-2038, U+203E-2040, U+2043-2044, U+204B-2050, U+2052-2071, U+2075-20A7, U+20B9-20DC, U+20DF-20F0,
  U+2101-2102, U+2104, U+2106-2108, U+210B-210E, U+2110-2112, U+2114-2115, U+2117-2120, U+2123-2125,
  U+2128-212A, U+212C-212D, U+212F-2134, U+2136-213A, U+213C-215E, U+219A-21B7, U+21BA-21C3, U+21C7-21CA,
  U+21CD-21CF, U+21D1, U+21D3, U+21D5-21E5, U+21EA-21F4, U+21F6-21FF, U+2201, U+2204, U+220C-220E, U+2210,
  U+2214, U+2216-2219, U+221B-221C, U+2221-2222, U+2224, U+222F-2233, U+2238-223C, U+223E-2242, U+2244,
  U+2246-2247, U+2249-224B, U+224D-225F, U+2263, U+2268-2269, U+226C-226D, U+2270-2271, U+2274-2275,
  U+2278-2281, U+2288-2289, U+228C-2294, U+229A-229F, U+22A1-22A4, U+22A6-22BE, U+22C0-22D9, U+22DC-22EE,
  U+22F0-2304, U+2308-2311, U+2313-2317, U+2319-2328, U+232B-23AF, U+23B2-23BD, U+23CD, U+23CF-23D9,
  U+23DC-2422, U+25AC-25B0, U+25B4-25B5, U+25B8-25BB, U+25BE-25BF, U+25C2-25C5, U+25C8, U+25CD, U+25D4-25E1,
  U+25E7-25EE, U+25F0-25FF, U+2604, U+2607-2608, U+260A-260D, U+2610-2615, U+2618-261B, U+2620-262E,
  U+2630-263F, U+2643-265F, U+2670-2671, U+267E-269F, U+26A1-26BC, U+26BF-26FF, U+2709, U+2720-2736,
  U+2772-2773, U+279B, U+27C0-2933, U+2936-29BE, U+29C0-29F9, U+29FC-2AFF, U+2B12-2B19, U+2B1B-2B54,
  U+A727-A792, U+1D400-1EEF1`;
const symbolFontCss = () => embeddedFont("QB Symbols", stixTwoMath, `font-weight: 400; unicode-range: ${symbolRange.trim()};`);
const symbolRanges = symbolRange.trim().split(/,\s*/).map((part) => part.slice(2).split("-").map((hex) => parseInt(hex, 16)));
// Whether `text` has a character only the symbol face sets; a paper without one stays small.
function needsSymbols(text) {
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code >= 0x104 && symbolRanges.some(([from, to = from]) => code >= from && code <= to)) return true;
  }
  return false;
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
      case "region": {
        const left = token.side === "left";
        const variant = left ? ' region--left' : '';
        const gutter = left ? ` style="--label-length: ${[...token.label].length}"` : '';
        return `<div class="region${variant}" data-label="[${escapeText(token.label)}]"${gutter}><div class="fit">${markupHtml(token.children)}</div></div>`;
      }
      case "align": return `<div class="align-${token.align}">${markupHtml(token.children)}</div>`;
      case "graph": return `<div class="graph">${graphSvg(token.source)}</div>`;
      case "inlinebox": return `<span class="ibox${token.blank ? " blank" : ""}">${markupHtml(token.children)}</span>`;
      case "dots": return `<em class="dots">${markupHtml(token.children)}</em>`;
      case "math": return mathHtml(token.value, token.display);
      case "subscript": {
        const value = escapeText(token.compact).replace(/[₀-₉]+/gu, (digits) => `<span class="subscript-digits">${digits}</span>`);
        return `<span class="subscript-run">${value}</span>`;
      }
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

// The school forms set every choice on a line of its own, as their originals do, unless all five
// are as short as numbers.
function choicesHtml(question, style = "csat") {
  if (!question.choices.length || question.inlineChoices) return "";
  const fitted = choiceColumns(question.choices);
  const columns = style === "csat" || fitted === question.choices.length ? fitted : 1;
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

// "[1~5]" on a CSAT paper, "[1 ~ 5]" on a 모의고사 one, "(1-5)" on a 정기시험 one.
function rangeLabel(numbers, style = "csat") {
  const contiguous = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  const [open, through, close] = style === "school" ? ["(", "-", ")"] : style === "mock" ? ["[", " ~ ", "]"] : ["[", "~", "]"];
  if (numbers.length === 1) return open + numbers[0] + close;
  return open + (contiguous ? numbers[0] + through + numbers.at(-1) : numbers.join(", ")) + close;
}

const roundPoints = (value) => Math.round(value * 100) / 100;
const typeGroups = { single: "선택형", multiple: "선택형", short: "단답형", essay: "서술형", code: "코드 작성" };

// "선택형 20문항 70점, 서술형 4문항 30점이며, 총 100점입니다."
function pointsSummary(questions) {
  const groups = new Map();
  for (const question of questions) {
    const group = groups.get(typeGroups[question.type]) ?? { count: 0, points: 0 };
    group.count++;
    group.points += question.points;
    groups.set(typeGroups[question.type], group);
  }
  const total = roundPoints(questions.reduce((sum, question) => sum + question.points, 0));
  const parts = [...groups].map(([label, group]) => `${label} ${group.count}문항${groups.size > 1 ? " " + roundPoints(group.points) + "점" : ""}`);
  return `${parts.join(", ")}${groups.size > 1 ? "이며" : ""}, 총 ${total}점입니다.`;
}

// A teacher's lines (the exam's 안내) as ※ notes, one a line.
function noteLines(text) {
  return String(text ?? "").split("\n").map((line) => line.trim().replace(/^※\s*/u, "")).filter(Boolean)
    .map((line) => `<p class="note">※ ${markupHtml(parseExamMarkup(line))}</p>`).join("");
}

// A boxed saying: its lines centred, a line opening with a dash (who said it) set right, and the
// lines after it (where it is from) set right and smaller.
function quoteHtml(text) {
  if (!text) return "";
  let cited = false;
  return `<div class="quote">${text.split("\n").map((line) => {
    const source = /^\s*[-–—―]/u.test(line);
    const kind = source ? ' class="source"' : cited ? ' class="cited"' : "";
    cited ||= source;
    return `<p${kind}>${line.trim() ? markupHtml(parseExamMarkup(line.trim())) : "&nbsp;"}</p>`;
  }).join("")}</div>`;
}

// A passage's title written as its instruction ("[1~3] 다음 글을 읽고 물음에 답하시오.", "단어의 뜻으로
// 틀린 것을 고르시오.") becomes the instruction line, its numbers counted again; any other title is
// printed under the usual instruction.
const rangePrefix = /^\s*[[(（［〔]\s*\d+\s*(?:[~∼〜～\-–—,]\s*\d+\s*)*[\])）］〕]\s*/u;
const instructionEnd = /(?:시오|하라|십시오|세요|[?？])\s*\.?\s*$/u;
function passageHead(passage, numbers, style) {
  const range = rangeLabel(numbers, style);
  const title = String(passage.title ?? "").trim();
  if (title && (rangePrefix.test(title) || instructionEnd.test(title))) {
    return { instruction: `${range} ${markupHtml(parseExamMarkup(title.replace(rangePrefix, "")))}`, title: "" };
  }
  return { instruction: `${range} 다음 글을 읽고 물음에 답하시오.`, title };
}

const checkHtml = "<aside class=\"check\"><b>※ 확인 사항</b><p>◦ 답안지의 해당란에 필요한 내용을 정확히 기입(표기)했는지 확인하시오.</p></aside>";

// What opens the first column and what closes the last: the 모의고사 paper's boxed notes and saying,
// the 정기시험 paper's notes; then "- 끝 -" and the check box or the saying.
function paperEnds(exam, style) {
  const paper = exam.paper ?? {};
  if (style === "mock") {
    const minutes = exam.settings?.durationMinutes;
    const notes = noteLines(exam.description) + `<p class="note">※ ${pointsSummary(exam.questions)}</p>`
      + (minutes ? `<p class="note time">※ 제한 시간은 ${minutes}분입니다.</p>` : "");
    return { lead: `<div class="notice">${notes}</div>${quoteHtml(paper.quote)}`, tail: `<p class="the-end">- 끝 -</p>${checkHtml}` };
  }
  if (style === "school") {
    const total = roundPoints(exam.questions.reduce((sum, question) => sum + question.points, 0));
    const same = exam.questions.every((question) => question.points === exam.questions[0]?.points);
    const counted = `전체 <u>${exam.questions.length}문항, ${total}점</u>입니다.`;
    const summary = same && exam.questions.length ? `각 문항의 배점은 ${exam.questions[0].points}점이며, ${counted}` : `문항에 따라 배점이 다르니, 각 물음의 끝에 표시된 배점을 참고하시오. ${counted}`;
    return { lead: `<div class="notice">${`<p class="note">※ ${summary}</p>`}${noteLines(exam.description)}</div>`, tail: `<p class="the-end">- 끝 -</p>${quoteHtml(paper.quote)}` };
  }
  return { lead: "", tail: checkHtml };
}

function questionSections(exam, style = "csat") {
  const passages = new Map(exam.passages.map((passage) => [passage.id, passage]));
  const numbersByPassage = new Map();
  exam.questions.forEach((question, index) => {
    if (!passages.has(question.passageId)) return;
    if (!numbersByPassage.has(question.passageId)) numbersByPassage.set(question.passageId, []);
    numbersByPassage.get(question.passageId).push(index + 1);
  });
  const rendered = new Set();
  const { lead, tail } = paperEnds(exam, style);
  // The school papers set a shared passage in a box.
  const boxed = style !== "csat";
  return lead + exam.questions.map((question, index) => {
    const passage = passages.get(question.passageId);
    let passageHtml = "";
    if (passage && !rendered.has(passage.id)) {
      rendered.add(passage.id);
      const { instruction, title } = passageHead(passage, numbersByPassage.get(passage.id), style);
      // A passage may be only an instruction over a group of questions ("[1~5] 단어의 뜻으로 …").
      const content = (title ? `<p class="passage-title">${escapeText(title)}</p>` : "") + (String(passage.content ?? "").trim() ? textBlock(passage.content) : "");
      passageHtml = `<section class="passage${content ? "" : " heading-only"}"><p class="instruction">${instruction}</p>`
        + (!content ? "" : boxed ? `<div class="passage-box">${content}</div>` : content) + "</section>";
    }
    const image = question.imageUrl && imagePattern.test(question.imageUrl) ? `<img src="${escapeText(question.imageUrl)}" alt="문항 그림">` : "";
    const table = question.table?.length
      ? `<table>${question.table.map((row, rowIndex) => `<tr>${row.map((cell) => {
          const tag = rowIndex ? "td" : "th";
          return `<${tag}>${markupHtml(parseExamMarkup(cell))}</${tag}>`;
        }).join("")}</tr>`).join("")}</table>`
      : "";
    const answer = ["single", "multiple"].includes(question.type) ? choicesHtml(question, style)
      : `<div class="answer-space${question.type === "essay" || question.type === "code" ? " long" : ""}"></div>`;
    return `${passageHtml}<article class="question"><div class="prompt"><b class="number">${index + 1}.</b>`
      + `<div class="text fit">${promptHtml(question)}</div></div>`
      + `<div class="body">${question.passage ? textBlock(question.passage, "own-passage") : ""}${image}${table}${answer}</div></article>`;
  }).join("") + tail;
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

// The CSAT names the social and natural sciences 탐구 영역.
const areaNames = { 사회: "사회탐구", 과학: "과학탐구" };
const seoulClock = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function seoulDate(value, separator, time = false) {
  const date = new Date(value);
  if (!Number.isFinite(+date)) return "";
  const part = Object.fromEntries(seoulClock.formatToParts(date).map(({ type, value: text }) => [type, text]));
  return [part.year, part.month, part.day].join(separator) + (time ? ` ${part.hour}:${part.minute}` : "");
}

// "출제: 구현민 / 초판: 2026/06/02 / 발행: 2026/06/22 18:37 (제 3판)", one a line.
function editionText(edition, style) {
  if (!edition) return "";
  const separator = style === "mock" ? "/" : "-";
  return [
    edition.author ? `출제: ${edition.author}` : "",
    `초판: ${seoulDate(edition.first, separator)}`,
    `발행: ${seoulDate(edition.issued, separator, style === "mock")} (제 ${edition.version}판)`,
  ].filter(Boolean).join("\n");
}

const svgUrl = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

// About how wide `text` sets, in em, so a header line too long for its cell can be squeezed to fit.
function textEms(text) {
  let width = 0;
  for (const char of text) width += /[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯]/u.test(char) ? 1 : /\s/u.test(char) ? 0.3 : /[A-Z0-9]/.test(char) ? 0.62 : 0.52;
  return width;
}

function svgText(text, { x, y, size, weight = 400, anchor = "start", room, family, spacing }) {
  const squeeze = room && textEms(text) * size > room ? ` textLength="${room}" lengthAdjust="spacingAndGlyphs"` : "";
  const face = family ? ` font-family="${family}"` : "";
  const spaced = spacing ? ` letter-spacing="${spacing}"` : "";
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}"${anchor === "start" ? "" : ` text-anchor="${anchor}"`}${face}${spaced}${squeeze}>${escapeText(text)}</text>`;
}

// The forms' measures in millimetres, taken from the papers they copy: margins (the 모의고사
// paper's first page starts higher, its masthead in the page), the 정기시험 header box and its cells.
const MOCK = { top: 39.4, first: 13.6, side: 22, bottom: 28.5 };
const tenths = (value) => Math.round(value * 10) / 10;
const hundredths = (value) => Math.round(value * 100) / 100;
const SCHOOL = { top: 33, side: 12.3, bottom: 21.1, width: 185.4, header: 23.3, labelRow: 5.5, code: 23.6, approval: 17.2 };

// A 정기시험 paper's header, on every page: the exam, its date and subject on the left, as far as the
// fold; the subject code and the approval boxes (담당, 부장, 교감, 교장) on the right. Drawn as one
// picture for the page's top margin, in millimetres.
function schoolHeader(exam, paper) {
  const { width, header: height, labelRow } = SCHOOL;
  const roles = paper.approvals ?? DEFAULT_APPROVALS;
  const code = paper.code ? SCHOOL.code : 0;
  // With the code and four boxes the left part ends at the fold; more boxes share what it can spare.
  const approval = roles.length ? Math.min(SCHOOL.approval, (width - code - 70) / roles.length) : 0;
  const columns = [...(paper.code ? [["과목코드", code]] : []), ...roles.map((role) => [role, approval])];
  const left = hundredths(width - columns.reduce((sum, [, cell]) => sum + cell, 0));
  const lines = [`<rect x=".1" y=".1" width="${hundredths(width - 0.2)}" height="${hundredths(height - 0.2)}"/>`];
  const texts = [];
  let x = left;
  for (const [index, [label, cell]] of columns.entries()) {
    lines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}"/>`);
    // Short names are spread as on a printed form: "출 제", "검 토 1".
    const short = [...label].length <= 3;
    texts.push(svgText(short ? [...label].join(" ") : label, { x: hundredths(x + cell / 2), y: 4.05, size: 3.4, weight: 700, anchor: "middle", room: cell - 1.6, spacing: short ? 0.5 : 0 }));
    if (index === 0 && paper.code) texts.push(svgText(paper.code, { x: hundredths(x + cell / 2), y: 15.9, size: 5.3, anchor: "middle", room: cell - 2, family: "'Noto Serif CJK KR', serif" }));
    x = hundredths(x + cell);
  }
  if (columns.length) lines.push(`<line x1="${left}" y1="${labelRow}" x2="${width}" y2="${labelRow}"/>`);
  const facts = [paper.date && `시험일 : ${paper.date}`, paper.target && `대상 : ${paper.target}`].filter(Boolean).join(" ");
  const rows = [[paper.heading || exam.title, 4.95, 400], ...(facts ? [[facts, 3.75, 400]] : []), [`과목명 : ${exam.subjectLabel || exam.subject}`, 4.6, 700]];
  const ys = rows.length === 3 ? [7, 13.1, 19.3] : [8.6, 18.2];
  rows.forEach(([text, size, weight], index) => texts.push(svgText(text, { x: 1.6, y: ys[index], size, weight, room: left - 3.2 })));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">`
    + `<g fill="none" stroke="#111" stroke-width=".2">${lines.join("")}</g>`
    + `<g fill="#111" font-family="'Noto Serif CJK KR', serif">${texts.join("")}</g></svg>`;
}

const diagonal = svgUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 100L100 0" fill="none" stroke="#111" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>');

// The page rules of each paper: margins, the running header and the foot. Each also gives the height
// a column has on a page after the first, in millimetres, for fitLines.
function pageSetup(exam, style, running) {
  const paper = exam.paper ?? {};
  if (style === "mock") {
    const { top, first, side, bottom } = MOCK;
    const area = (areaNames[exam.subject] ?? exam.subject) + " 영역";
    // The 고 1 tab sits by the fold, the page number outside: left on an even page, right on an odd one.
    const tab = (side) => paper.grade
      ? `content: ${cssString(paper.grade)}; width: 19.4mm; height: 7.6mm; margin: auto 0 2.2mm; margin-${side}: auto; padding: 0; border: .6pt solid #111; border-radius: 3.8mm; text-align: center; vertical-align: middle; font: 400 13pt/1 "QB Symbols", "Noto Serif CJK KR", serif;`
      : "content: none;";
    const number = (side) => `content: counter(page); width: auto; height: auto; margin: 0; padding: 0 2mm 2.2mm; border: 0; border-radius: 0; text-align: ${side}; vertical-align: bottom; font: 400 22pt/1 "QB Symbols", "Noto Serif CJK KR", serif;`;
    const edition = editionText(exam.edition, style);
    return {
      column: tenths(297 - top - bottom),
      first: tenths(297 - first - bottom),
      css: `@page {
    size: A4;
    margin: ${top}mm ${side}mm ${bottom}mm;
    @top-left { ${tab("right")} }
    @top-center { content: ${cssString(area)}; font: 700 25pt/1 "QB Symbols", "Noto Sans CJK KR", sans-serif; vertical-align: bottom; padding-bottom: 2.4mm; }
    @top-right { ${number("right")} }
    ${edition ? `@bottom-left { content: ${cssString(edition)}; white-space: pre; font: 400 8.2pt/12.2pt "QB Symbols", "Noto Serif CJK KR", serif; text-align: left; vertical-align: top; }` : ""}
    @bottom-center { content: counter(page) "\\a ${"\\2007 ".repeat(8)}" counter(pages); white-space: pre; width: 16.8mm; height: 6.4mm; margin: auto 0 7.8mm; padding: .5mm .9mm 0; border: .6pt solid #111; background: ${diagonal} 0 0 / 100% 100% no-repeat; font: 400 8pt/2.7mm "QB Symbols", "Noto Serif CJK KR", serif; text-align: left; vertical-align: top; }
  }
  @page :left { @top-left { ${number("left")} } @top-right { ${tab("left")} } }
  @page :first { margin-top: ${first}mm; @top-left { content: none; } @top-center { content: none; } @top-right { content: none; } }`,
    };
  }
  if (style === "school") {
    const { top, side, bottom } = SCHOOL;
    const name = exam.subjectLabel || exam.subject;
    // "1학년   공 통 국 어 2   12-(1)": a short subject name is spread.
    const subject = [...name].length <= 5 ? [...name].join(" ") : name;
    const foot = [paper.grade, subject, ""].filter((part) => part !== undefined).join("\u2003\u2002");
    const edition = editionText(exam.edition, style);
    return {
      column: tenths(297 - top - bottom),
      first: tenths(297 - top - bottom),
      css: `@page {
    size: A4;
    margin: ${top}mm ${side}mm ${bottom}mm;
    @top-center { content: ${svgUrl(schoolHeader(exam, paper))}; vertical-align: bottom; padding-bottom: 1mm; font-size: 0; line-height: 0; }
    @bottom-center { content: ${cssString(foot)} counter(pages) "-(" counter(page) ")"; white-space: pre; font: 700 12.6pt/1 "QB Symbols", "Noto Sans CJK KR", sans-serif; letter-spacing: .07em; vertical-align: top; padding-top: 1.6mm; }
    ${edition ? `@bottom-right { content: ${cssString(edition)}; width: 38.8mm; white-space: pre; font: 400 8.8pt/10.4pt "QB Symbols", "Noto Serif CJK KR", serif; text-align: left; vertical-align: top; padding-top: 7.1mm; }` : ""}
  }`,
    };
  }
  return {
    column: 297 - 21 - 17,
    css: `@page {
    size: A4;
    margin: 21mm 14mm 17mm;
    @top-left { content: ""; border-bottom: 1.1pt solid #111; }
    @top-center { content: ${cssString(running)}; font: 700 12.5pt "QB Symbols", "Noto Sans CJK KR", sans-serif; letter-spacing: .12em; vertical-align: bottom; padding-bottom: 3mm; border-bottom: 1.1pt solid #111; }
    @top-right { content: ""; border-bottom: 1.1pt solid #111; }
    @bottom-center { content: counter(page) " / " counter(pages); font: 500 8.5pt "QB Symbols", "Noto Sans CJK KR", sans-serif; letter-spacing: .08em; vertical-align: top; padding-top: 4.5mm; }
  }
  @page :first { @top-left { content: none; border: 0; } @top-center { content: none; border: 0; } @top-right { content: none; border: 0; } }`,
  };
}

const sans = '"QB Symbols", "Noto Sans CJK KR", sans-serif';
const serif = '"QB Symbols", var(--latin), "Noto Serif CJK KR", serif';
// The 모의고사 and 정기시험 forms, set as their papers are: sizes, leading and spacing measured on them.
// Their papers set English in Batang, whose Latin letters are much smaller for the same Hangul; the
// serif's own Latin letters, scaled down, take their place (a little less on the 정기시험 paper,
// whose Batang is wider); digits keep their size.
const latinRange = "U+21-2F, U+3A-7E, U+A1-24F, U+2018-201F";
const FORM_CSS = `
  @font-face { font-family: "QB Latin"; src: local("NotoSerifCJKkr-Regular"), local("Noto Serif CJK KR"); font-weight: 400; size-adjust: 81%; unicode-range: ${latinRange}; }
  @font-face { font-family: "QB Latin"; src: local("NotoSerifCJKkr-Bold"), local("Noto Serif CJK KR Bold"); font-weight: 700; size-adjust: 81%; unicode-range: ${latinRange}; }
  @font-face { font-family: "QB Latin Wide"; src: local("NotoSerifCJKkr-Regular"), local("Noto Serif CJK KR"); font-weight: 400; size-adjust: 86%; unicode-range: ${latinRange}; }
  @font-face { font-family: "QB Latin Wide"; src: local("NotoSerifCJKkr-Bold"), local("Noto Serif CJK KR Bold"); font-weight: 700; size-adjust: 86%; unicode-range: ${latinRange}; }
  /* Both forms: the ※ notes, a boxed saying, "- 끝 -", a shared passage's box. */
  .notice { break-inside: avoid; }
  .note { padding-left: 1.1em; text-indent: -1.1em; }
  .note.time { color: #e0201b; }
  .note u { text-underline-offset: .18em; }
  .quote { border: .6pt solid #111; text-align: center; break-inside: avoid; }
  .quote p { font: 400 11pt/1.55 ${serif}; }
  .quote .source { margin-top: .3mm; text-align: right; font: 400 8pt/1.6 ${sans}; }
  .quote .cited { text-align: right; font: 400 6.6pt/1.55 ${serif}; }
  .the-end { margin: 3mm 0 2mm; font: 400 10pt/1.4 ${serif}; letter-spacing: .08em; break-after: avoid; }
  .passage { margin: 0 0 3mm; }
  .passage.heading-only { margin: 0; break-after: avoid; }
  .passage-box { padding: 1.4mm 2.2mm; border: .6pt solid #111; }
  .passage-title { margin: 0 0 .8mm; }
  .instruction { margin: 0 0 1.5mm; }
  .prompt { column-gap: 1mm; align-items: baseline; }
  .choices { margin-top: .4mm; row-gap: 0; }
  .choices li { column-gap: 1mm; }
  .check { margin-top: 5mm; font-size: 8.6pt; }

  /* 모의고사: the masthead on the first page, the running header's rule on the others. */
  body.paper-mock { --latin: "QB Latin"; width: 166mm; font: 8.4pt/12.2pt ${serif}; word-spacing: .14em; }
  .head-rule { position: fixed; top: 0; left: 0; right: 0; border-top: 1pt solid #111; z-index: 0; }
  .mock-head { padding-bottom: 1.5mm; border-bottom: 1pt solid #111; }
  .mock-head::after { content: none; }
  .mock-head .series { text-align: center; font: 400 15pt/1.3 ${sans}; }
  .mock-head .title-row { margin: 1mm 0 0; }
  .mock-head .grade { justify-self: start; width: 23.7mm; height: 8.4mm; border: .6pt solid #111; border-radius: 4.2mm; text-align: center; font: 400 14pt/8.1mm ${serif}; }
  .mock-head .grade:empty { visibility: hidden; }
  .mock-head h1 { font: 700 25pt/1.1 ${sans}; letter-spacing: 0; text-indent: 0; }
  .mock-head h1 small { font-size: .7em; }
  .mock-head .subtitle { margin-top: .8mm; text-align: center; font: 400 10pt/1.35 ${sans}; }
  .paper-mock .columns { column-gap: 4.3mm; padding-top: 2.6mm; }
  .paper-mock .notice { margin: 0 0 1.6mm; padding: 1mm 1.6mm 1.2mm; border: .6pt solid #111; }
  .paper-mock .note { font: 400 8.5pt/15pt ${serif}; }
  .paper-mock .quote { margin: 0 0 2.8mm; padding: 1.2mm 2.2mm 1mm; }
  .paper-mock .instruction { padding-left: 2.5mm; text-indent: -2.5mm; font: 700 8.4pt/12.2pt ${sans}; word-spacing: 0; }
  .paper-mock .question { margin-bottom: 9mm; }
  .paper-mock .number { font: 700 9.6pt/1 ${sans}; word-spacing: 0; }
  .paper-mock .body { padding-left: 2.5mm; }
  /* A passage's first line is indented, as on the paper (saving drops the spaces a teacher typed). */
  .paper-mock .own-passage, .paper-mock .passage-box > .text { text-indent: 2.6mm; }
  .paper-mock .own-passage *, .paper-mock .passage-box > .text * { text-indent: 0; }
  .paper-mock .own-passage { margin: 1.2mm 0 1.4mm; }
  .paper-mock .own-passage > .box { margin: 1.4mm 0 1.4mm -2.1mm; padding: 1.2mm 1.8mm; }
  .paper-mock .the-end { text-align: right; }

  /* 정기시험: the header box in the top margin, the rule over the foot. */
  body.paper-school { --latin: "QB Latin Wide"; width: ${SCHOOL.width}mm; font: 9pt/13.5pt ${serif}; word-spacing: .14em; }
  .foot-rule { position: fixed; bottom: 0; left: 0; right: 0; border-bottom: .9pt solid #111; z-index: 0; }
  .paper-school .columns { column-gap: 6.4mm; padding-top: .2mm; }
  .paper-school .notice { margin: 2.6mm 0 8mm; padding: 0 0 0 2.3mm; border: 0; }
  .paper-school .note { font: 700 9.6pt/13.5pt ${sans}; letter-spacing: .07em; word-spacing: 0; }
  .paper-school .instruction { padding-left: 2.9mm; text-indent: -2.9mm; font: 400 9pt/13.5pt ${serif}; }
  .paper-school .question { margin-bottom: 10mm; }
  .paper-school .number { font: inherit; }
  .paper-school .body { padding-left: 0; }
  .paper-school .own-passage { margin: 1.2mm 0 1.4mm; }
  .paper-school .quote { margin: 4mm 0 0; padding: 2mm 3mm 1.6mm; }
  .paper-school .quote p:not(.source):not(.cited) { font-weight: 700; }
  .paper-school .the-end { text-align: center; }
`;

// The first page's head: the CSAT masthead with name and examinee number boxes, or the 모의고사
// one (the exam's name, the 고 1 tab, "과학탐구 영역(통합과학)" and a line under it). The
// 정기시험 paper has its header in the page margin instead.
function masthead(exam, type, style, suffix) {
  if (style === "school") return "";
  if (style === "mock") {
    const paper = exam.paper ?? {};
    const area = (areaNames[exam.subject] ?? exam.subject) + " 영역";
    return `<header class="masthead mock-head">
  <p class="series">${escapeText(paper.heading || exam.title)}</p>
  <div class="title-row"><p class="grade">${escapeText(paper.grade ?? "")}</p><h1>${escapeText(area)}${exam.subjectLabel ? `<small>(${escapeText(exam.subjectLabel)})</small>` : ""}</h1><p></p></div>
  ${paper.subtitle ? `<p class="subtitle">${escapeText(paper.subtitle)}</p>` : ""}
</header>`;
  }
  const area = (exam.subjectLabel || exam.subject) + " 영역";
  const period = type === "question" ? periods[exam.subject] : null;
  const total = roundPoints(exam.questions.reduce((sum, question) => sum + question.points, 0));
  const facts = [`${exam.questions.length}문항`, exam.settings?.durationMinutes ? exam.settings.durationMinutes + "분" : null, `${total}점`].filter(Boolean).join(" · ");
  const examinee = type === "question"
    ? `<div class="examinee"><span>성명</span><span class="name-box"></span><span>수험 번호</span><span class="digits">${"<i></i>".repeat(8)}</span></div>`
    : "";
  return `<header class="masthead">
  <p class="kicker">${escapeText(exam.title)} ${suffix}</p>
  <div class="title-row"><p class="period">${period ? `제 ${period} 교시` : ""}</p><h1>${escapeText(area)}</h1><p class="facts">${facts}</p></div>
  ${examinee}
  ${type === "question" && exam.description ? textBlock(exam.description, "exam-note") : ""}
</header>`;
}

export function examHtml(exam, type) {
  const suffix = { question: "문제지", answer: "정답표", explanation: "해설지" }[type];
  // Only the question paper takes the teacher's PDF 양식; answer and explanation papers keep the CSAT's.
  const style = type === "question" && PAPER_STYLES.includes(exam.paper?.style) ? exam.paper.style : type === "question" ? "mock" : "csat";
  const area = (exam.subjectLabel || exam.subject) + " 영역";
  const running = type === "question" ? area : `${area} ${suffix}`;
  const page = pageSetup(exam, style, running);
  const head = masthead(exam, type, style, suffix);
  const body = type === "question" ? `<main class="columns">${questionSections(exam, style)}</main>`
    : type === "answer" ? `<main class="answers">${answerTable(exam)}</main>`
    : `<main class="columns">${explanationSections(exam)}</main>`;

  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>${escapeText(exam.title)} ${suffix}</title>
<style>
  ${body.includes("<code") ? codeFontCss() : ""}
  ${body.includes("<math") || body.includes('class="subscript-digits"') ? mathFontCss() : ""}
  ${needsSymbols(exam.title + area + (exam.description ?? "") + head + body + page.css) ? symbolFontCss() : ""}
  ${page.css}
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { width: 182mm; margin: 0; color: #111; font: 10pt/1.62 "QB Symbols", "Noto Serif CJK KR", serif; font-kerning: normal; }
  h1, h2, p { margin: 0; }
  b, strong, .number, .instruction, th { font-family: "QB Symbols", "Noto Sans CJK KR", sans-serif; }
  strong { font-weight: 700; }

  /* The centre line repeats on every page, the last one included, and meets the running header's rule.
     The first page's masthead sits on top of it. */
  .frame { position: fixed; top: 0; bottom: 0; left: 50%; border-left: .55pt solid #111; z-index: 0; }
  .type-answer .frame { display: none; }

  .masthead { position: relative; z-index: 1; background: #fff; }
  .kicker { text-align: center; font: 500 9pt "QB Symbols", "Noto Sans CJK KR", sans-serif; letter-spacing: .14em; color: #222; }
  .title-row { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; margin: 2.4mm 0 3mm; }
  .period { justify-self: start; padding: .9mm 3.2mm; border: 1.1pt solid #111; border-radius: 1.6mm; font: 700 10.5pt "QB Symbols", "Noto Sans CJK KR", sans-serif; letter-spacing: .08em; }
  .period:empty { visibility: hidden; }
  h1 { font: 800 25pt/1.15 "QB Symbols", "Noto Sans CJK KR", sans-serif; letter-spacing: .32em; text-indent: .32em; }
  .facts { justify-self: end; font: 500 8.5pt "QB Symbols", "Noto Sans CJK KR", sans-serif; color: #333; }
  .examinee { display: flex; align-items: center; gap: 2.4mm; font: 600 9pt "QB Symbols", "Noto Sans CJK KR", sans-serif; }
  .name-box { width: 38mm; height: 7mm; border: .8pt solid #111; margin-right: auto; }
  .digits { display: flex; }
  .digits i { width: 6mm; height: 7mm; border: .8pt solid #111; margin-left: -.8pt; }
  .masthead::after { content: ""; display: block; margin-top: 3mm; border-top: 2.2pt solid #111; border-bottom: .6pt solid #111; height: .9mm; }
  .exam-note { margin-top: 2.5mm; font-size: 9pt; color: #222; }

  .columns { column-count: 2; column-gap: 9mm; column-fill: auto; padding-top: 2.6mm; box-decoration-break: clone; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; word-break: keep-all; text-align: justify; text-justify: inter-character; }
  .text.latin { text-justify: inter-word; word-break: normal; }
  .subscript-run { display: inline-block; white-space: nowrap; letter-spacing: normal; word-spacing: normal; }
  .subscript-digits { font-family: "QB Math", serif; }
  u { text-decoration: underline; text-decoration-thickness: .075em; text-underline-offset: .2em; text-decoration-skip-ink: none; }
  math { font-family: "QB Math", math, "Noto Serif CJK KR", serif; }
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
  .region::after { content: attr(data-label); position: absolute; top: 50%; right: -8.2mm; transform: translateY(-50%); font: 600 9pt/1 "QB Symbols", "Noto Sans CJK KR", sans-serif; white-space: nowrap; }
  .region--left { margin-inline: calc(4mm + var(--label-length) * 3.6mm) 0; padding: 0 0 0 2.5mm; break-inside: avoid; }
  .region--left::before { left: 0; right: auto; border-left: .7pt solid #111; border-right: 0; }
  .region--left::after { right: calc(100% + 1mm); font: 400 10pt/1 "QB Symbols", "Noto Serif CJK KR", serif; }
  .align-center { text-align: center; text-align-last: center; }
  .align-right { text-align: right; text-align-last: right; }
  .ibox { margin: 0 .2mm; padding: 0 .6mm; border: .6pt solid #111; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  .ibox.blank { display: inline-block; min-width: 9mm; line-height: 1.3; vertical-align: -.4mm; }
  .dots { font-style: normal; -webkit-text-emphasis: filled dot; text-emphasis: filled dot; -webkit-text-emphasis-position: over right; text-emphasis-position: over right; }
  .box-label { position: absolute; top: 0; left: 50%; transform: translate(-50%, -55%); padding: 0 2mm; background: #fff; font: 600 9pt "QB Symbols", "Noto Sans CJK KR", sans-serif; letter-spacing: .4em; text-indent: .4em; line-height: 1.3; }
  table { border-collapse: collapse; margin: 2mm auto; width: 100%; table-layout: fixed; overflow-wrap: anywhere; font-size: 8.8pt; }
  td, th { border: .6pt solid #333; padding: .9mm 1.2mm; text-align: center; vertical-align: middle; }
  th { font-weight: 600; background: #f1f1f1; }
  img { display: block; max-width: 100%; max-height: 88mm; margin: 2.5mm auto; object-fit: contain; }
  .graph { margin: 2.2mm 0 1.6mm; text-align: center; line-height: 1; white-space: normal; }
  .graph > svg { display: inline-block; max-width: 100%; height: auto; color: #111; }
  code { font: 8.4pt/1.4 "QB Code", "QB Symbols", "Noto Sans Mono CJK KR", monospace; font-variant-ligatures: none; letter-spacing: 0; }
  pre { margin: 1.6mm 0; padding: 1.4mm 2.6mm; border: .6pt solid #9a9a9a; border-radius: 1.2mm; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; word-break: normal; letter-spacing: 0; font: 8.2pt/1.55 "QB Code", "QB Symbols", "Noto Sans Mono CJK KR", monospace; font-variant-ligatures: none; }
  pre > code { font: inherit; }
  pre.code { position: relative; margin: 2.6mm 0; padding: 0; border: .6pt solid #9a9a9a; border-radius: 1.2mm; overflow: hidden; background: #f3f3f3; color: #1f1f1f; text-align: left; text-align-last: auto; word-break: normal; letter-spacing: 0; font: 8.2pt/1.55 "QB Code", "QB Symbols", "Noto Sans Mono CJK KR", monospace; font-variant-ligatures: none; tab-size: 4; break-inside: avoid; }
  .choices pre.code { margin: 0; }
  .choices pre.code:not([data-language])::before { display: none; }
  .choices pre.code:not([data-language]) > code { border-top: 0; }
  pre.code::before { content: attr(data-label); display: block; width: fit-content; max-width: 100%; padding: .55mm 3mm .6mm; border-top: .9pt solid #005fb8; border-right: .5pt solid #c8c8c8; background: #fff; color: #1f1f1f; font: 600 7.4pt/1.35 "QB Symbols", "Noto Sans CJK KR", sans-serif; white-space: nowrap; }
  pre.code[data-language]::after { content: attr(data-language); position: absolute; top: .75mm; right: 2.6mm; color: #6e6e6e; font: 500 6.8pt/1.35 "QB Symbols", "Noto Sans CJK KR", sans-serif; }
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
  .answer-table td.no { font-weight: 700; font-family: "QB Symbols", "Noto Sans CJK KR", sans-serif; }
  .answer-table td.key { font-size: 11pt; }
  .answer-table tr > :nth-child(3n):not(:last-child) { border-right-width: 1.6pt; }
  .answer-total { margin-top: 3mm; text-align: right; font: 500 9pt "QB Symbols", "Noto Sans CJK KR", sans-serif; }
  .explained { margin-bottom: 6mm; }
  .explain-head { margin-bottom: 1.2mm; }
  .explain-head .key { font-family: "QB Symbols", "Noto Sans CJK KR", sans-serif; font-weight: 600; }
${style === "csat" ? "" : FORM_CSS}
</style></head><body class="type-${type} paper-${style}${exam.subject === "수학" ? " subject-math" : ""}" data-column="${page.column}"${page.first ? ` data-first="${page.first}"` : ""}>
<div class="frame" aria-hidden="true"></div>
${style === "mock" ? '<div class="head-rule" aria-hidden="true"></div>' : style === "school" ? '<div class="foot-rule" aria-hidden="true"></div>' : ""}
${head}
${body}
</body></html>`;
}

// Runs inside the page before printing, setting the paper as a typesetter would a CSAT paper:
// - formulas are spaced as TeX spaces them: nothing around + − = in a sub- or superscript or under a
//   limit ("k=1", "x→2"), a sign that begins a term set close ("x=−1"), no blank after a radical;
// - choices that do not each fit their cell on one line go fewer to a row (5 → 3 → 1, 4 → 2 → 1);
// - a line followed by a word or formula that just misses gets its letters tightened (at most
//   `squeeze` em per letter) so it joins the line;
// - Korean lines are justified as papers set in Hangul are: their spaces open, by at most `spread` em
//   each, and only what that leaves goes between letters, at most `fill` em each; a line that needs
//   more still (a formula too wide for it went down) is left that much short, its letters never
//   standing apart.
async function fitLines({ squeeze, spread, fill }) {
  await document.fonts.ready;
  tidyMath();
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
    fitChoices();
    fitBlocks();
    // A region taller than a full column must flow from the space it already has: the column's
    // height on a page (data-column, the page less its margins) less column padding and region margins.
    const fullColumn = ((Number(document.body.dataset.column) || 297 - 21 - 17) - 2.6 - 2.8) * 96 / 25.4;
    for (const region of document.querySelectorAll(".region--left")) {
      if (region.offsetHeight > fullColumn) region.style.breakInside = "auto";
    }
    if (document.body.dataset.first) spreadQuestions();
  } finally {
    for (const restore of flows) restore();
  }

  // The 모의고사 and 정기시험 papers set their questions at even steps down each column: the room a
  // column has to spare is shared out after its questions, each kept with the passage or heading
  // over it. The questions are packed into columns as the printed paper will break them (a page's
  // height less its margins, the first page's less the masthead), each column's spare room is
  // divided among its questions, and the last column keeps the usual gap. A paper with a question
  // taller than a column keeps the usual gaps throughout.
  function spreadQuestions() {
    const flow = document.querySelector(".columns");
    const questions = [...(flow?.children ?? [])].filter((child) => child.classList.contains("question"));
    if (!questions.length) return;
    const mm = 96 / 25.4;
    const usual = parseFloat(getComputedStyle(questions[0]).marginBottom) || 0;
    const least = usual * 0.55;
    const safety = 1.5 * mm;
    const pad = parseFloat(getComputedStyle(flow).paddingTop) || 0;
    const head = document.querySelector(".masthead");
    const headHeight = head ? head.getBoundingClientRect().height + (parseFloat(getComputedStyle(head).marginBottom) || 0) : 0;
    const capacity = (index) => (index < 2 ? Number(document.body.dataset.first) * mm - headHeight : Number(document.body.dataset.column) * mm) - pad;
    // Each question with what is over it (a passage, a heading); what opens the paper stays apart,
    // what closes it goes with the last question.
    const lead = [];
    const units = [];
    let over = [];
    for (const child of flow.children) {
      if (child.classList.contains("question")) {
        units.push([...over, child]);
        over = [];
      } else if (units.length || over.length || child.classList.contains("passage")) over.push(child);
      else lead.push(child);
    }
    units.at(-1).push(...over);
    for (const question of questions) question.style.marginBottom = "0px";
    const origin = flow.getBoundingClientRect().top + pad;
    const leadHeight = units[0][0].getBoundingClientRect().top - origin;
    const heights = units.map((unit) => unit.at(-1).getBoundingClientRect().bottom + (parseFloat(getComputedStyle(unit.at(-1)).marginBottom) || 0) - unit[0].getBoundingClientRect().top);
    const columns = [];
    let current = { index: 0, units: [], height: leadHeight, used: leadHeight };
    for (const [index, height] of heights.entries()) {
      if (current.used > 0 && current.used + height > capacity(current.index)) {
        columns.push(current);
        current = { index: current.index + 1, units: [], height: 0, used: 0 };
      }
      if (height > capacity(current.index)) {
        for (const question of questions) question.style.marginBottom = "";
        return;
      }
      current.units.push(index);
      current.height += height;
      current.used += height + least;
    }
    columns.push(current);
    for (const [at, column] of columns.entries()) {
      if (!column.units.length) continue;
      const spare = (capacity(column.index) - column.height - safety) / column.units.length;
      const gap = at === columns.length - 1 ? Math.max(0, Math.min(usual, spare)) : Math.max(0, spare);
      // "- 끝 -" follows the last question closely.
      for (const index of column.units) questions[index].style.marginBottom = index === questions.length - 1 && over.length ? "0px" : gap + "px";
    }
  }

  // Declared inside: page.evaluate sends only this one function to the page.
  function tidyMath() {
    const scripts = new Set(["msub", "msup", "msubsup", "munder", "mover", "munderover", "mmultiscripts", "mroot"]);
    // After these a sign is between two terms; after any other operator, or first, it begins one.
    const closing = /^[)\]}|‖!′″⟩]$/;
    for (const mo of document.querySelectorAll("math mo")) {
      const sign = /^[+−±∓-]$/.test(mo.textContent.trim());
      let script = false;
      for (let node = mo; node.parentElement && node.localName !== "math"; node = node.parentElement) {
        if (scripts.has(node.parentElement.localName) && node !== node.parentElement.firstElementChild) {
          script = true;
          break;
        }
      }
      const before = mo.previousElementSibling;
      const leading = sign && (!before || (before.localName === "mo" && !closing.test(before.textContent.trim())));
      if (script || leading) {
        mo.setAttribute("lspace", "0em");
        mo.setAttribute("rspace", "0em");
      }
    }
    // With a math font Chromium leaves about .4em blank after each radical's bar.
    for (const radical of document.querySelectorAll("math msqrt, math mroot")) {
      const parts = radical.localName === "mroot" ? [radical.firstElementChild] : [...radical.children];
      const end = Math.max(...parts.filter(Boolean).map((part) => part.getBoundingClientRect().right));
      const blank = radical.getBoundingClientRect().right - end;
      const em = parseFloat(getComputedStyle(radical).fontSize);
      if (Number.isFinite(blank) && blank > 0.1 * em) radical.style.marginInlineEnd = -(blank - 0.05 * em) + "px";
    }
  }

  function fitChoices() {
    for (const list of document.querySelectorAll(".choices")) {
      let columns = parseInt(list.style.getPropertyValue("--columns"), 10) || 1;
      while (columns > 1 && !oneLine(list)) {
        columns = columns === 4 || columns === 2 ? columns / 2 : columns > 3 ? 3 : 1;
        list.style.setProperty("--columns", String(columns));
      }
    }
    // Whether every choice, set without wrapping, fits its cell: "3+2√2" ran into the next choice.
    function oneLine(list) {
      return [...list.querySelectorAll(":scope > li > .text")].every((text) => {
        text.style.whiteSpace = "pre";
        const range = document.createRange();
        range.selectNodeContents(text);
        const wide = range.getBoundingClientRect().width;
        text.style.whiteSpace = "";
        return wide <= text.clientWidth + 0.5;
      });
    }
  }

  function fitBlocks() {
    const skip = "math, .subscript-run, pre, code, svg, .box-label";
    for (const block of document.querySelectorAll(".fit")) {
      const owned = (node) => node.closest(".fit") === block;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement.closest(skip) && owned(node.parentElement) && (node.data.trim() || !/\n/.test(node.data))) texts.push(node);
      }
      // Each word and each space between words in a span of its own: words are tightened, spaces opened.
      for (const node of texts) {
        const fragment = document.createDocumentFragment();
        for (const part of node.data.split(/(\s+)/)) {
          if (!part) continue;
          if (/\n/.test(part)) fragment.append(part);
          else {
            const span = document.createElement("span");
            span.className = /^\s+$/.test(part) ? "s" : "w";
            span.textContent = part;
            fragment.append(span);
          }
        }
        node.replaceWith(fragment);
      }
      // Formulas and subscript runs take up space as single items, without letter adjustments.
      const tokens = [...block.querySelectorAll(".w, .s, math, .subscript-run")].filter(owned);
      const order = new Map(tokens.map((token, index) => [token, index]));
      const items = tokens.filter((token) => !token.classList.contains("s"));
      if (items.length < 2) continue;

      const style = getComputedStyle(block);
      const em = parseFloat(style.fontSize);
      // English passages are justified between words by the browser already.
      const korean = !block.classList.contains("latin");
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
      const isWord = (item) => item.classList.contains("w");
      const leftOf = (item) => item.getClientRects()[0]?.left ?? NaN;
      const rightOf = (item) => {
        const rects = item.getClientRects();
        return rects[rects.length - 1]?.right ?? NaN;
      };
      // In a line each item starts where the one before it ended, or further right; a formula's height says nothing.
      const sameLine = (before, after) => leftOf(after) >= rightOf(before) - 0.5;
      const gapRange = (before, after) => {
        const range = document.createRange();
        range.setStartAfter(before);
        range.setEndBefore(after);
        return range;
      };
      const spaced = (before, after) => /\s/.test(gapRange(before, after).toString());
      const letters = (list) => list.reduce((count, item) => count + (isWord(item) ? item.textContent.length : 0), 0);
      const lineEnd = (from) => {
        let last = from;
        while (last + 1 < items.length && sameLine(items[last], items[last + 1])) last++;
        return last;
      };
      // A line before a line break, a box, a picture or a graph is never spread, and needs nothing.
      const forced = (last) => {
        const gap = gapRange(items[last], items[last + 1]);
        return gap.toString().includes("\n") || !!gap.cloneContents().querySelector?.("br, div, pre, img, table, svg");
      };
      // Calls `fit` on each line that a line of the same paragraph follows, finding each line only once
      // the ones before it are done: tightening a line pulls words up from the next.
      const eachLine = (fit) => {
        for (let first = 0; first < items.length;) {
          const last = lineEnd(first);
          if (last + 1 >= items.length) break;
          if (!forced(last)) fit(first, last);
          first = lineEnd(first) + 1;
        }
      };

      // A formula and what is written against it ("f(x)의", "5를", "(단,") never part at a line's end.
      const outer = (item) => (item.localName === "math" ? item.closest(".katex") : null) ?? item;
      for (let first = 0; first < items.length;) {
        let last = first;
        while (last + 1 < items.length && order.get(items[last + 1]) === order.get(items[last]) + 1 && !spaced(items[last], items[last + 1])) last++;
        const group = items.slice(first, last + 1);
        first = last + 1;
        if (group.length < 2 || !group.some((item) => item.localName === "math" || item.classList.contains("subscript-run"))) continue;
        const nodes = group.map(outer);
        const parent = nodes[0].parentNode;
        if (nodes.some((node) => node.parentNode !== parent) || !nodes.every((node, index) => index === 0 || node.previousSibling === nodes[index - 1])) continue;
        const glue = document.createElement("span");
        glue.style.whiteSpace = "nowrap";
        nodes[0].before(glue);
        glue.append(...nodes);
      }

      const tighten = (first, last) => {
        const end = items[last];
        const next = items[last + 1];
        // What went down: the next item and what is glued to it ("f(x)의").
        let glued = last + 1;
        while (glued + 1 < items.length && sameLine(items[glued], items[glued + 1]) && !spaced(items[glued], items[glued + 1])) glued++;
        const unit = items.slice(last + 1, glued + 1);
        const tightened = items.slice(first, glued + 1).filter(isWord);
        const count = letters(tightened);
        const overflow = rightOf(end) + (spaced(end, next) ? space : 0) + rightOf(items[glued]) - leftOf(next) - edge();
        if (!(overflow > 0 && overflow + 0.5 <= squeeze * em * count && unit.every((item) => item.getClientRects().length === 1))) return;
        const spacing = -((overflow + 0.5) / count);
        for (const word of tightened) word.style.letterSpacing = spacing + "px";
        if (lineEnd(first) < glued) for (const word of tightened) word.style.letterSpacing = "";
      };

      const justify = (first, last) => {
        const end = items[last];
        if (end.closest(".align-center, .align-right")) return;
        const slack = edge() - rightOf(end) - 0.5;
        const gaps = tokens.slice(order.get(items[first]) + 1, order.get(end)).filter((token) => token.classList.contains("s"));
        const words = items.slice(first, last + 1).filter(isWord);
        const count = gaps.reduce((total, gap) => total + gap.textContent.length, 0);
        if (slack < 0.5 || (!count && !words.length)) return;
        // Spaces open first, as in a paper set in Hangul; what they cannot take goes, a little, between letters.
        const opened = count ? Math.min(slack / count, spread * em) : 0;
        const rest = slack - opened * count;
        const own = letters(words);
        const between = own && rest > 0.5 ? Math.min(rest / own, fill * em) : 0;
        // Added to the paper's own word spacing (the forms widen it).
        const base = parseFloat(style.wordSpacing) || 0;
        for (const gap of gaps) gap.style.wordSpacing = base + opened + "px";
        if (between) for (const word of words) word.style.letterSpacing = (parseFloat(word.style.letterSpacing) || 0) + between + "px";
        // Opening a line never moves a word, but rounding might: then the line stays as it was.
        if (lineEnd(first) === last && rightOf(end) <= edge() + 0.5) return;
        for (const gap of gaps) gap.style.wordSpacing = "";
        if (between) for (const word of words) word.style.letterSpacing = (parseFloat(word.style.letterSpacing) || 0) - between + "px";
      };

      eachLine(tighten);
      if (korean) eachLine(justify);
      else block.style.textAlign = "";
    }
  }
}

const cacheLimit = 8;
const cacheByteLimit = 16 * 1024 * 1024;
const renderConcurrency = 3;
const defaultPendingRenders = 32;
const maxPendingRenders = 64;
const maxPendingGraphs = 4;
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

function pendingRenderLimit() {
  const setting = process.env.QB_RENDER_MAX_PENDING;
  const limit = Number(setting);
  return setting?.trim() && Number.isInteger(limit) && limit >= 0 && limit <= maxPendingRenders ? limit : defaultPendingRenders;
}

function takeRenderSlot(graph, signal) {
  signal?.throwIfAborted();
  if (activeRenders < renderConcurrency) {
    activeRenders++;
    return;
  }
  if (waitingRenders.length >= pendingRenderLimit() || (graph && waitingRenders.filter(job => job.graph).length >= maxPendingGraphs)) {
    throw new HttpError(503, "PDF와 그래프를 만드는 중이에요. 잠시 후 다시 시도해 주세요.");
  }
  return new Promise((resolve, reject) => {
    const job = {
      graph,
      start() {
        signal?.removeEventListener("abort", abort);
        resolve();
      },
    };
    function abort() {
      const index = waitingRenders.indexOf(job);
      if (index >= 0) waitingRenders.splice(index, 1);
      reject(signal.reason);
    }
    waitingRenders.push(job);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

async function renderWhenReady(html, render = renderPdf, { graph = false, signal } = {}) {
  await takeRenderSlot(graph, signal);
  try {
    signal?.throwIfAborted();
    const output = await render(html);
    signal?.throwIfAborted();
    return output;
  } finally {
    const next = waitingRenders.shift();
    if (next) next.start();
    else activeRenders--;
  }
}

// A graph (```그래프) drawn as a PNG, for the MCP tool that lets an AI check what it wrote.
export async function graphPng(svg, { signal } = {}) {
  const html = `<!doctype html><meta charset="utf-8"><style>${symbolFontCss()}html,body{margin:0;background:#fff;color:#111}div{display:inline-block;padding:12px;font:16px "QB Symbols","Noto Serif CJK KR",serif}</style><div>${svg}</div>`;
  return renderWhenReady(html, (markup) => withPage(markup, { deviceScaleFactor: 2, signal }, async (page) => {
    await page.evaluate(loadFonts);
    return await page.locator("div").first().screenshot({ type: "png", timeout: 10000 });
  }), { graph: true, signal });
}

// The embedded faces load only when text first needs them, and a face that is not first in its list
// (the math face behind the Korean ones) does not hold the text back while it loads: printed at once,
// ϕ or ≒ could still be an empty box. Every face is loaded before the page is measured or printed.
function loadFonts() {
  return Promise.all([...document.fonts].map((font) => font.load().catch(() => null))).then(() => document.fonts.ready).then(() => undefined);
}

// A plain printed page (the live quiz's word list): its own layout, printed once the fonts are in.
export function documentPdf(html) {
  return renderWhenReady(html, (markup) => withPage(markup, { media: "print" }, async (page) => {
    await page.evaluate(loadFonts);
    return await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 10000 });
  }));
}

function renderPdf(html) {
  return withPage(html, { media: "print" }, async (page) => {
    await page.evaluate(loadFonts);
    await page.evaluate(fitLines, { squeeze: 0.075, spread: 0.8, fill: 0.05 });
    return await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 10000 });
  });
}

// Opens `html` in a fresh, offline browser with page scripts off, runs `use` on the page and closes it.
async function withPage(html, { media, signal, ...contextOptions }, use) {
  let directory;
  let browser;
  let closing;
  function close() {
    if (browser) closing ??= browser.close().catch(error => {
      if (!signal?.aborted) throw error;
    });
    return closing;
  }
  const abort = () => { void close(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    signal?.throwIfAborted();
    directory = await mkdtemp(path.join(tmpdir(), "qbank-pdf-"));
    signal?.throwIfAborted();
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
    signal?.throwIfAborted();
    // Page scripts stay off; the PDF's line fitting runs through the automation channel only.
    const context = await browser.newContext({ ...contextOptions, javaScriptEnabled: false, serviceWorkers: "block", offline: true });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    if (media) await page.emulateMedia({ media });
    await page.setContent(html, { timeout: 10000 });
    return await use(page);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
    try {
      await close();
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
}
