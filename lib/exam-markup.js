// Text markup shared by the exam screens and the exam PDF.
//
//   $…$ / $$…$$     inline / display math (KaTeX)
//   `code`          inline code, ```lang … ``` code block (```python main.py, ```출력: see code-highlight.js)
//   __밑줄__        underline (choice markers like ①__that__ point into a passage)
//   **굵게**        bold
//   [[글자]]        a word in a box, as Korean papers box a key word; [[   ]] is an empty box to fill
//   ^^글자^^        드러냄표: a dot over each letter
//   ```보기 … ```   a <보기> box, as on Korean national exam papers
//   ```박스 … ```   a plain box around a passage or a part of it (also ```상자, ```글상자);
//                   ```박스 자료 titles it <자료> like a <보기> box
//   ```[A] … ``` / ```[A] 왼쪽 … ```   a labelled bracket down the right or left of a passage region
//   ```가운데 … ``` / ```오른쪽 … ```   lines set centred, or to the right (a poem's source line)
//   ```그래프 … ```  a graph: axes, curves, points, shading, one item a line (see exam-graph.js)
//
// parseExamMarkup returns a token tree; each renderer turns it into React or HTML.

export const CHOICE_MARKS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫"];
const viewLabels = new Set(["보기", "box"]);
const boxInfo = /^(?:박스|상자|글상자)(?:\s+(.+))?$/;
const regionInfo = /^\[([^\[\]\s]{1,4})\](?:[ \t]+(왼쪽))?$/;
const alignments = { 가운데: "center", 오른쪽: "right" };
const graphLabels = new Set(["그래프", "graph"]);
const pattern = /```([^\n`]*)\n([\s\S]*?)```|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|`([^`\n]+)`|__(?=\S)([^\n]*?\S)__|\*\*(?=\S)([^\n]*?\S)\*\*|\[\[([^[\]\n]+?)\]\]|\^\^(?=\S)([^\n]*?\S)\^\^/g;

const subscriptDigit = /[₀-₉]/u;
export const subscriptGap = String.raw`[\t\p{Zs}\u200b\u2060\ufeff]`;
const subscriptGaps = new RegExp(`${subscriptGap}+`, "gu");
const subscriptCount = String.raw`[₀-₉]+(?:${subscriptGap}+[₀-₉]+)*`;
const subscriptWord = String.raw`(?<![A-Za-z0-9_₀-₉])[A-Za-z0-9]+(?:${subscriptGap}*${subscriptCount}[A-Za-z0-9]*)+`;
const subscriptRuns = new RegExp(subscriptWord, "gu");
const reactionArrow = /→|⟶|⇌|⇄|↔|⟷|->|<=>/u;
const mathArrow = /\\(?:to|rightarrow|longrightarrow|xrightarrow|leftarrow|longleftarrow|xleftarrow|leftrightarrow|longleftrightarrow|rightleftharpoons|leftrightharpoons)(?![a-zA-Z])/u;
const element = String.raw`[A-Z][a-z]?(?:${subscriptCount})?`;
// On a reaction line, operators separate compounds. A space after a subscript can be
// a copy/paste artifact within a compound (H₂ O, Fe₂ O₃). In prose it separates words.
const reactionRuns = new RegExp(String.raw`${subscriptWord}(?:(?<=[₀-₉])${subscriptGap}+(?:${element})+(?![A-Za-z0-9_₀-₉]))*`, "gu");
const splitCount = new RegExp(`[₀-₉]${subscriptGap}+[₀-₉]`, "u");
const simpleCompound = new RegExp(String.raw`^\d*(?:${element}${subscriptGap}*)+$`, "u");
const compactSubscript = value => value.replace(subscriptGaps, "");

function splitSubscriptText(text, lineNumber, reactionLines) {
  if (!subscriptDigit.test(text)) return [{ type: "text", value: text }];
  const tokens = [];
  let end = 0;
  let startOfLine = 0;
  for (const line of text.split("\n")) {
    const runs = reactionLines.has(lineNumber) ? reactionRuns : subscriptRuns;
    for (const {0: value, index} of line.matchAll(runs)) {
      const start = startOfLine + index;
      if (start > end) tokens.push({ type: "text", value: text.slice(end, start) });
      // Keep the original text for existing reading highlights.
      tokens.push({ type: "subscript", value, compact: compactSubscript(value) });
      end = start + value.length;
    }
    startOfLine += line.length + 1;
    lineNumber++;
  }
  if (end < text.length) tokens.push({ type: "text", value: text.slice(end) });
  return tokens;
}

// A reaction's arrow may be its own inline math token, between two plain text segments.
function withSubscriptRuns(tokens) {
  const lines = new Set();
  let line = 0;
  const starts = tokens.map(token => {
    const start = line;
    if (token.type === "text") {
      const parts = token.value.split("\n");
      parts.forEach((part, index) => { if (reactionArrow.test(part)) lines.add(start + index); });
      line += parts.length - 1;
    } else if (isBlock(token) || token.display) {
      line++;
    } else if (token.type === "math" && (reactionArrow.test(token.value) || mathArrow.test(token.value))) {
      lines.add(line);
    }
    return start;
  });
  return tokens.flatMap((token, index) => token.type === "text" ? splitSubscriptText(token.value, starts[index], lines) : [token]);
}

// KaTeX needs a contiguous Unicode count. Only join element groups in actual reactions
// or a complete compound whose pasted count is already split.
export function compactMathSubscripts(value) {
  if (!subscriptDigit.test(value)) return value;
  const inReaction = reactionArrow.test(value) || mathArrow.test(value);
  const normalize = text => text.replace(inReaction || (splitCount.test(text) && simpleCompound.test(text))
    ? reactionRuns : subscriptRuns, compactSubscript);
  const textBlocks = /(\\text(?:normal|rm)?[\t ]*\{)([^{}]*)\}/gu;
  return normalize(value.replace(textBlocks, (_, open, content) => open + normalize(content) + "}"));
}

// The blocks a fence makes, apart from code: boxes, a bracketed region and aligned lines.
function fenceBlock(info, body) {
  const children = () => parseExamMarkup(body);
  if (viewLabels.has(info)) return { type: "box", label: "보기", children: children() };
  const box = boxInfo.exec(info);
  if (box) return { type: "box", label: box[1]?.trim() ?? "", children: children() };
  const region = regionInfo.exec(info);
  if (region) return { type: "region", label: region[1], ...(region[2] ? { side: "left" } : {}), children: children() };
  if (alignments[info]) return { type: "align", align: alignments[info], children: children() };
  if (graphLabels.has(info)) return { type: "graph", source: body };
  return null;
}

// Tokens that stand as blocks of their own, apart from display math.
export const isBlock = (token) => ["box", "pre", "region", "align", "graph"].includes(token.type);

export function parseExamMarkup(value) {
  const text = String(value ?? "");
  const tokens = [];
  let position = 0;
  let trimNextNewline = false;
  const pushText = (part) => {
    if (trimNextNewline && part.startsWith("\n")) part = part.slice(1);
    trimNextNewline = false;
    if (part) tokens.push({ type: "text", value: part });
  };
  // A block (code or <보기> box) owns the line breaks around it, so "text\n```…```\ntext" leaves no blank lines.
  const pushBlock = (token) => {
    const previous = tokens.at(-1);
    if (previous?.type === "text" && previous.value.endsWith("\n")) {
      previous.value = previous.value.slice(0, -1);
      if (!previous.value) tokens.pop();
    }
    tokens.push(token);
    trimNextNewline = true;
  };

  for (const match of text.matchAll(pattern)) {
    pushText(text.slice(position, match.index));
    const [, lang, block, display, inline, code, underline, bold, boxed, dots] = match;
    if (block !== undefined) {
      const info = lang.trim();
      const body = block.replace(/\n$/, "");
      pushBlock(fenceBlock(info, body) ?? { type: "pre", value: body, info });
    } else if (display !== undefined) tokens.push({ type: "math", value: display, display: true });
    else if (inline !== undefined) tokens.push({ type: "math", value: inline, display: false });
    else if (code !== undefined) tokens.push({ type: "code", value: code });
    else if (underline !== undefined) tokens.push({ type: "underline", children: parseExamMarkup(underline) });
    else if (bold !== undefined) tokens.push({ type: "bold", children: parseExamMarkup(bold) });
    else if (boxed !== undefined) tokens.push(boxed.trim() ? { type: "inlinebox", children: parseExamMarkup(boxed) } : { type: "inlinebox", blank: true, children: [{ type: "text", value: boxed }] });
    else if (dots !== undefined) tokens.push({ type: "dots", children: parseExamMarkup(dots) });
    position = match.index + match[0].length;
  }
  pushText(text.slice(position));
  return subscriptDigit.test(text) ? withSubscriptRuns(tokens) : tokens;
}

// One-line text for lists and previews: "$f(1)$의 __값__은?" reads "f(1)의 값은?".
export function plainExamText(value) {
  const flatten = (tokens) => tokens.map((token) => {
    if (token.type === "box") return " " + (token.label ? `<${token.label}> ` : "") + flatten(token.children) + " ";
    if (token.type === "region") return ` [${token.label}] ` + flatten(token.children) + " ";
    if (token.type === "align") return " " + flatten(token.children) + " ";
    if (token.type === "graph") return " [그래프] ";
    if (token.blank) return "□";
    if (token.children) return flatten(token.children);
    return token.compact ?? token.value;
  }).join("");
  return flatten(parseExamMarkup(value)).replace(/\s+/g, " ").trim();
}

// Rough printed width of a choice, in Hangul letters; blocks, display math and line breaks never fit a row.
function choiceWidth(tokens) {
  let width = 0;
  for (const token of tokens) {
    if (isBlock(token) || token.display) return Infinity;
    if (token.children) {
      width += choiceWidth(token.children);
      continue;
    }
    const text = token.type === "math" ? token.value.replace(/\\[a-zA-Z]+|[{}^_\s]/g, "") : token.compact ?? token.value;
    if (text.includes("\n")) return Infinity;
    for (const char of text) width += /[가-힣ㄱ-ㅎ一-龥①-⑫]/.test(char) ? 1 : 0.56;
  }
  return width;
}

// Choices per row, as on a CSAT paper: all five on one row when they are a word or two,
// three per row for short phrases, otherwise one per line.
export function choiceColumns(choices) {
  if (!choices?.length) return 1;
  const widest = Math.max(...choices.map((choice) => choiceWidth(parseExamMarkup(choice))));
  return widest <= 2.6 && choices.length <= 5 ? choices.length : widest <= 7 ? 3 : 1;
}

// How many distinct circled numbers (①…⑫) a text marks, used to match a question's choices to its passage.
export function countChoiceMarks(...values) {
  const text = values.join("\n");
  let count = 0;
  while (count < CHOICE_MARKS.length && text.includes(CHOICE_MARKS[count])) count++;
  return count;
}
