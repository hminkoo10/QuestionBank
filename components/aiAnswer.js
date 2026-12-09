// The AI helper's answers: short markdown (paragraphs, lists, headings, tables, quotes, code)
// with ==highlighter== marks, read into blocks for AiMarkdown.jsx. Read while the answer
// streams, so an unclosed block simply runs to the end of the text.
// More comes from what the AI can do on the student's screen (lib/ai-assistant.js, siteTools):
// ```퀴즈 blocks, 확인 문제 answered in the chat; ```그래프 blocks, drawn as the exam draws its
// graphs; ```흐름 blocks, steps joined by arrows; and [[보기:…]]-style buttons.

import {graphSvg, parseGraph} from "../lib/exam-graph.js";

const itemPattern = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const fencePattern = /^\s*(```|~~~)\s*([^\s`~]*)/;
// What a fence's info string makes of it: a quiz, a graph, a flow chart, or else code.
const drawnFences = [[/^(퀴즈|quiz)$/i, "quiz"], [/^(그래프|graph)$/i, "graph"], [/^(흐름|흐름도|flow)$/i, "flow"]];
const fenceType = info => drawnFences.find(([pattern]) => pattern.test(info))?.[1] ?? "code";
const headingPattern = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const rulePattern = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const tableRow = line => /^\s*\|/.test(line);
const quoteLine = line => /^\s{0,3}>/.test(line);
const indentOf = line => /^\s*/.exec(line)[0].replace(/\t/g, "    ").length;
const ordered = marker => /\d/.test(marker);
const maxBlockDepth = 24;

// GPT-style models put math in \( \) and \[ \]; the exam markup reads $ and $$.
export function normalizeAnswer(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n")
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, math) => `$$${math.trim()}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, math) => `$${math.trim()}$`);
}

const startsBlock = line => fencePattern.test(line) || headingPattern.test(line) || rulePattern.test(line) || tableRow(line) || quoteLine(line) || itemPattern.test(line);

function dedent(lines) {
  const indent = Math.min(...lines.filter(line => line.trim()).map(indentOf));
  return lines.map(line => line.replace(/\t/g, "    ").slice(Number.isFinite(indent) ? indent : 0));
}

function readList(lines, start, depth) {
  const first = itemPattern.exec(lines[start]);
  const indent = indentOf(lines[start]);
  const list = {type: "list", ordered: ordered(first[2]), start: Number.parseInt(first[2], 10) || 1, items: []};
  let index = start;
  const sameLevel = line => {
    const match = itemPattern.exec(line ?? "");
    return match && indentOf(line) <= indent + 1 && ordered(match[2]) === list.ordered;
  };
  while (index < lines.length) {
    const line = lines[index];
    const match = itemPattern.exec(line);
    if (match && indentOf(line) <= indent + 1) {
      if (ordered(match[2]) !== list.ordered) break;
      list.items.push({text: match[3], rest: []});
      index += 1;
    } else if (!line.trim()) {
      let next = index + 1;
      while (next < lines.length && !lines[next].trim()) next += 1;
      if (sameLevel(lines[next])) index = next;
      else if (next < lines.length && indentOf(lines[next]) > indent + 1) {
        list.items.at(-1).rest.push("");
        index = next;
      } else break;
    } else if (indentOf(line) > indent + 1) {
      list.items.at(-1).rest.push(line);
      index += 1;
    } else break;
  }
  for (const item of list.items) item.children = item.rest.length ? parseBlocks(dedent(item.rest), depth + 1) : [];
  return [list, index];
}

const cells = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
const separator = row => row.length > 0 && row.every(cell => /^:?-{2,}:?$/.test(cell));

export function parseBlocks(lines, depth = 0) {
  // Keep deeply nested content readable without exhausting the stack when a saved answer opens.
  if (depth >= maxBlockDepth) return [{type: "paragraph", text: lines.join("\n")}];
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = fencePattern.exec(line);
    if (fence) {
      const body = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(fence[1])) body.push(lines[index++]);
      // Still streaming while the closing fence has not come: a 확인 문제 or a graph waits for all of it.
      const closed = index < lines.length;
      index += 1;
      const type = fenceType(fence[2]);
      blocks.push(type === "code" ? {type, text: body.join("\n")} : {type, text: body.join("\n"), closed});
      continue;
    }
    const heading = headingPattern.exec(line);
    if (heading) {
      blocks.push({type: "heading", text: heading[1]});
      index += 1;
      continue;
    }
    if (rulePattern.test(line)) {
      blocks.push({type: "rule"});
      index += 1;
      continue;
    }
    if (tableRow(line)) {
      const rows = [];
      while (index < lines.length && tableRow(lines[index])) rows.push(cells(lines[index++]));
      const head = rows.length > 1 && separator(rows[1]) ? rows[0] : null;
      blocks.push({type: "table", head, rows: rows.slice(head ? 2 : 0).filter(row => !separator(row))});
      continue;
    }
    if (quoteLine(line)) {
      const body = [];
      while (index < lines.length && quoteLine(lines[index])) body.push(lines[index++].replace(/^\s{0,3}>\s?/, ""));
      blocks.push({type: "quote", children: parseBlocks(body, depth + 1)});
      continue;
    }
    if (itemPattern.test(line)) {
      const [list, next] = readList(lines, index, depth);
      blocks.push(list);
      index = next;
      continue;
    }
    const body = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim() && !startsBlock(lines[index])) body.push(lines[index++].trim());
    blocks.push({type: "paragraph", text: body.join("\n")});
  }
  return blocks;
}

// ==marks== outside `code`, so "a==b" in code stays as it is. Inside a mark, $math$ and `code`
// are taken whole and a lone "=" is plain text, so "==핵심: $n(A\cap B)=0$은 …==" is marked too.
// Each character has one reading ($ or ` opens a span when another closes it on the line, else it
// stands alone), so a line with many $…$ and no closing == is still read in linear time.
const markPattern = /(`[^`\n]+`)|==(?=\S)((?:\$[^$\n]*\$|\$(?![^$\n]*\$)|`[^`\n]*`|`(?![^`\n]*`)|[^=$`\n]|=(?!=))+?)==/g;

export function splitMarks(text) {
  const parts = [];
  let plain = "";
  let position = 0;
  for (const match of text.matchAll(markPattern)) {
    plain += text.slice(position, match.index);
    position = match.index + match[0].length;
    if (match[1]) {
      plain += match[1];
      continue;
    }
    if (plain) parts.push({mark: false, text: plain});
    parts.push({mark: true, text: match[2]});
    plain = "";
  }
  plain += text.slice(position);
  if (plain) parts.push({mark: false, text: plain});
  return parts;
}

export const answerBlocks = text => parseBlocks(normalizeAnswer(text).split("\n"));

// A 확인 문제 the AI set in a ```퀴즈 block:
//   문제: …   ① …  ② …   정답: ②   해설: …
// With no choices the student types the answer ("정답: 답1 또는 답2"). `valid` is false when the
// block lacks a question or an answer the choices can check.
const choiceLine = /^\s*([\u2460-\u246b])\s*(.*)$/;
const fieldLine = /^\s*(문제|질문|정답|답|해설|풀이)\s*[:：]\s*(.*)$/;
export function parseQuiz(text) {
  const question = [];
  const choices = [];
  const explanation = [];
  let answer = "";
  let part = "question";
  for (const line of String(text ?? "").split("\n")) {
    const field = fieldLine.exec(line);
    const choice = choiceLine.exec(line);
    if (field && ["문제", "질문"].includes(field[1])) {
      part = "question";
      question.push(field[2]);
    } else if (field && ["정답", "답"].includes(field[1]) && part !== "explanation") {
      part = "answer";
      answer = field[2].trim();
    } else if (field) {
      part = "explanation";
      explanation.push(field[2]);
    } else if (choice && (part === "question" || part === "choices")) {
      part = "choices";
      choices.push({mark: choice[1], text: choice[2].trim()});
    } else if (part === "question") question.push(line);
    else if (part === "choices" && line.trim()) choices.at(-1).text += " " + line.trim();
    else if (part === "explanation") explanation.push(line);
  }
  const marks = choices.map(choice => choice.mark);
  // The key as a mark (②), or as its number (2, 2번).
  const correct = choices.length ? [...new Set([
    ...[...answer].map(letter => marks.indexOf(letter)).filter(index => index >= 0),
    ...[...answer.matchAll(/(?<!\d)(\d{1,2})(?!\d)/g)].map(match => Number(match[1]) - 1).filter(index => index >= 0 && index < choices.length && ![...answer].some(letter => marks.includes(letter))),
  ])] : [];
  const answers = choices.length ? [] : answer.split(/\s+또는\s+|\s*\|\s*/).map(item => item.trim()).filter(Boolean);
  const prompt = question.join("\n").trim();
  return {
    question: prompt, choices, correct, answers, explanation: explanation.join("\n").trim(),
    valid: Boolean(prompt) && (choices.length ? choices.length >= 2 && correct.length > 0 : answers.length > 0),
  };
}

// A ```그래프 block as SVG, in the exam's graph markup (lib/exam-graph.js); null when no line of
// it could be read. Lines it cannot read are left out, and $ around a formula is dropped, since
// the AI writes its math that way everywhere else.
export function answerGraph(text) {
  try {
    const graph = parseGraph(String(text ?? "").replace(/\$/g, ""));
    return graph.items.length ? graphSvg(graph) : null;
  } catch {
    return null;
  }
}

// The steps of a ```흐름 block: one a line, or several on a line joined by →. A step may start with
// a short name ("원인: …"), and list markers or arrows in front of it are dropped.
const flowMarker = /^\s*(?:[-*•▶➜⇒→]|\d{1,2}[.)]|[\u2460-\u2473])\s*/;
const flowName = /^([^\d$:：]{1,12}?)\s*[:：]\s+(\S.*)$/;
export function flowSteps(text) {
  return String(text ?? "").split("\n")
    .flatMap(line => line.split(/\s+(?:→|->|⇒|➜)\s+/))
    .map(step => step.replace(flowMarker, "").trim())
    .filter(Boolean)
    .slice(0, 12)
    .map(step => {
      const named = flowName.exec(step);
      return named ? {name: named[1].trim(), text: named[2]} : {name: "", text: step};
    });
}

// Buttons the AI puts in its answer: [[보기:인용]] points at text on the page, [[문항:3]] moves to
// a question, [[발음:word]] reads a word aloud, [[학습:a|b]] and [[즐겨찾기:a|b]] pick cards.
// Other [[…]] (a boxed word in a passage) stay as they are.
export const ACTION_KINDS = {보기: "point", 문항: "question", 발음: "pronounce", 학습: "study", 즐겨찾기: "favorite"};
const actionPattern = /\[\[\s*(보기|문항|발음|학습|즐겨찾기)\s*[:：]\s*([^\[\]\n]+?)\s*\]\]/g;
// The start of a button still streaming in at the end of the text, kept out of sight until it closes.
const actionTail = /\[\[\s*(?:보기|문항|발음|학습|즐겨찾기|보|문|발|학|즐|즐겨|즐겨찾)?\s*(?:[:：][^\[\]\n]*)?\]?$/;

export function splitActions(text) {
  const parts = [];
  let position = 0;
  for (const match of String(text).matchAll(actionPattern)) {
    if (match.index > position) parts.push({text: text.slice(position, match.index)});
    parts.push({action: ACTION_KINDS[match[1]], value: match[2].replace(/^["'“”「『]+|["'“”」』]+$/g, "").trim()});
    position = match.index + match[0].length;
  }
  let rest = String(text).slice(position);
  const tail = actionTail.exec(rest);
  if (tail && tail[0].length > 1) rest = rest.slice(0, tail.index);
  if (rest) parts.push({text: rest});
  return parts;
}

// The cards an [[학습:…]] or [[즐겨찾기:…]] names, by front (or else back), as the AI wrote them.
export function namedCards(value, cards, keyOf = text => String(text ?? "").trim().toLowerCase().replace(/\s+/g, " ")) {
  const byFront = new Map();
  const byBack = new Map();
  for (const card of cards) {
    if (!byFront.has(keyOf(card.front))) byFront.set(keyOf(card.front), card);
    if (!byBack.has(keyOf(card.back))) byBack.set(keyOf(card.back), card);
  }
  const find = name => byFront.get(keyOf(name)) ?? byBack.get(keyOf(name));
  const found = [];
  for (const piece of String(value).split("|")) {
    const card = find(piece);
    if (card) found.push(card);
    else for (const part of piece.split(/[,，、]/)) {
      const named = find(part);
      if (named) found.push(named);
    }
  }
  return [...new Set(found)];
}

// Reads `data:` events from a server-sent event stream.
export async function* readEvents(body) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    buffer += value.replace(/\r\n?/g, "\n");
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const data = buffer.slice(0, cut).split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).replace(/^ /, "")).join("\n");
      buffer = buffer.slice(cut + 2);
      if (data) yield JSON.parse(data);
    }
  }
}

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const particle = "(?=\\s*(?:[은는이가을를의에도만과와랑]|[?.!,~]|$))";

// The questions of the exam a message names, in the order it names them: "3번 문제", "문항 3번",
// "서답형 1". A bare "3번" usually means choice ③, so a plain number counts only beside 문제 or 문항.
export function namedQuestions(text, questions) {
  const found = [];
  for (const {id, number} of questions) {
    const label = String(number ?? "").trim();
    if (!label) continue;
    const name = escapeRegExp(label).replace(/\s+/g, "\\s*");
    const patterns = /^\d+(?:-\d+)?$/.test(label)
      ? [`(?<![\\d-])${name}\\s*번(?:째)?\\s*(?:문제|문항)`, `(?:문제|문항)\\s*${name}(?![\\d-])(?:\\s*번|${particle})`]
      : [`(?<![가-힣A-Za-z\\d])${name}(?![\\d-])`];
    for (const pattern of patterns) {
      for (const match of String(text).matchAll(new RegExp(pattern, "g"))) found.push({id, start: match.index, end: match.index + match[0].length});
    }
  }
  // "서답형 1번 문제" names 서답형 1, not also question 1: the longer of two overlapping names wins.
  found.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const kept = [];
  for (const match of found) {
    if (kept.some(other => match.start < other.end && other.start < match.end)) continue;
    kept.push(match);
  }
  return [...new Set(kept.map(match => match.id))];
}
