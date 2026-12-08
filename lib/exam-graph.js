// Graphs in exam questions, drawn as on a CSAT paper: thin black axes with arrows, x, y and O,
// curves, dashed guide lines, filled and open points, shaded areas. A teacher writes one item a line
// inside a ```그래프 fence:
//
//   x: -2 ~ 4                     the x range (y: … the y range; left out, it is worked out)
//   y = x^2 - 2x, 이름 y=f(x)      a curve, labelled at its right end
//   y = 2x - 1, 0 ≤ x ≤ 3, 점선    a part of a line, dashed (끝점 marks the ends: ● for ≤, ○ for <)
//   x = 1, 점선                    a vertical line
//   점 A(1, -1)  /  빈점 (2, 1)    a point (빈점: an open circle), labelled; 보조선 draws dashed
//                                  lines to the axes and writes its coordinates on them
//   선분 A B  /  직선 (0, 1) (2, 3)  a segment between two points, or the whole line through them
//                                  (이름 l names it, 점선 dashes it)
//   원 (0, 0), 2                   a circle with its centre and radius
//   색칠 x^2, 0, 0 ≤ x ≤ 2         shades the area between two curves (the second left out: the x-axis)
//   글자 (3, 4) y=g(x)             text at a point
//   격자 / 눈금 / 너비 320           a grid, numbered ticks, the width in pixels
//
// Formulas take + - * / ^, brackets, |x|, sqrt or √, sin cos tan, log (log_2 x), ln, exp, π and e,
// written as text (2x, x(x-1), 2^x) or as TeX (\frac{1}{x}). Nothing is evaluated as code: a formula
// is parsed into a small tree of numbers and operations.
//
// graphSvg returns the SVG markup, the same for the exam screens and the exam PDF.

const MAX_LINES = 60;
const MAX_FORMULA = 200;

export class GraphError extends Error {}

// --- Formulas ------------------------------------------------------------------------------

const functions = {
  sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs,
  ln: Math.log, exp: Math.exp, log: Math.log10,
};
const names = ["sqrt", "sin", "cos", "tan", "abs", "log", "ln", "exp", "pi", "x", "e"];

// TeX and the symbols people type, rewritten into the plain form the parser reads.
function plainFormula(text) {
  let value = String(text).trim();
  for (let previous; previous !== value;) {
    previous = value;
    value = value.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "(($1)/($2))");
    value = value.replace(/\\sqrt\s*\{([^{}]*)\}/g, "sqrt(($1))");
  }
  return value
    .replace(/\\left|\\right|\\,|\\;|\\!|\\ /g, "")
    .replace(/\\(cdot|times)/g, "*").replace(/\\div/g, "/")
    .replace(/\\(sin|cos|tan|ln|log|exp|sqrt|pi)/g, "$1")
    .replace(/[{]/g, "(").replace(/[}]/g, ")")
    .replace(/[−–]/g, "-").replace(/[×·∙]/g, "*").replace(/÷/g, "/")
    .replace(/π/g, "pi").replace(/²/g, "^2").replace(/³/g, "^3")
    .replace(/\s+/g, " ");
}

function tokenize(text) {
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === " ") { index++; continue; }
    const number = /^(?:\d+\.?\d*|\.\d+)/.exec(text.slice(index));
    if (number) {
      tokens.push({ type: "number", value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    if (/[a-z]/i.test(char)) {
      const rest = text.slice(index).toLowerCase();
      const name = names.find(item => rest.startsWith(item));
      if (!name) throw new GraphError(`'${char}'는 식에 쓸 수 없어요. 변수는 x만 쓸 수 있어요.`);
      tokens.push({ type: "name", value: name });
      index += name.length;
      continue;
    }
    if ("+-*/^()|_√".includes(char)) {
      tokens.push({ type: char });
      index++;
      continue;
    }
    throw new GraphError(`'${char}'는 식에 쓸 수 없어요.`);
  }
  return tokens;
}

// A negative number to a fractional power, as x^(1/3): the real root when the power's denominator is odd.
function power(base, exponent) {
  if (base >= 0 || Number.isInteger(exponent)) return base ** exponent;
  for (const denominator of [3, 5, 7, 9]) {
    const numerator = Math.round(exponent * denominator);
    if (Math.abs(exponent * denominator - numerator) < 1e-9) {
      const magnitude = (-base) ** exponent;
      return numerator % 2 ? -magnitude : magnitude;
    }
  }
  return NaN;
}

// Recursive descent over the tokens; each rule returns a function of x.
function parseTokens(tokens) {
  let position = 0;
  let absDepth = 0;
  const peek = () => tokens[position];
  const take = type => {
    if (peek()?.type !== type) throw new GraphError(type === ")" ? "괄호가 닫히지 않았어요." : "식을 끝까지 읽지 못했어요.");
    return tokens[position++];
  };
  // Can the next token begin a factor written right after another (2x, 3(x+1), x|x|, 2√x)?
  const startsFactor = () => {
    const token = peek();
    if (!token) return false;
    if (token.type === "|") return absDepth === 0;
    return ["number", "name", "(", "√"].includes(token.type);
  };

  function expression() {
    let left = term();
    while (peek()?.type === "+" || peek()?.type === "-") {
      const op = tokens[position++].type;
      const right = term();
      const a = left;
      left = op === "+" ? x => a(x) + right(x) : x => a(x) - right(x);
    }
    return left;
  }
  function term() {
    let left = unary();
    for (;;) {
      const token = peek();
      if (token?.type === "*" || token?.type === "/") {
        position++;
        const right = unary();
        const a = left;
        left = token.type === "*" ? x => a(x) * right(x) : x => a(x) / right(x);
      } else if (startsFactor()) {
        if (token.type === "number" && tokens[position - 1]?.type === "number") throw new GraphError("수와 수 사이에 연산 기호를 넣어 주세요.");
        const right = powerOf();
        const a = left;
        left = x => a(x) * right(x);
      } else return left;
    }
  }
  function unary() {
    if (peek()?.type === "-") { position++; const inner = unary(); return x => -inner(x); }
    if (peek()?.type === "+") { position++; return unary(); }
    return powerOf();
  }
  function powerOf() {
    const base = primary();
    if (peek()?.type !== "^") return base;
    position++;
    const exponent = unary();
    return x => power(base(x), exponent(x));
  }
  // The argument of sin, log, √ …: in brackets, or the factors written after it (sin 2x, √3x).
  function argument() {
    if (peek()?.type === "(") return primary();
    if (!startsFactor()) throw new GraphError("함수 뒤에 값이 없어요.");
    let value = powerOf();
    while (startsFactor() && peek()?.type !== "name" || peek()?.type === "name" && peek().value === "x") {
      const right = powerOf();
      const a = value;
      value = x => a(x) * right(x);
    }
    return value;
  }
  function primary() {
    const token = tokens[position++];
    if (!token) throw new GraphError("식이 중간에 끝났어요.");
    if (token.type === "number") return () => token.value;
    if (token.type === "(") {
      const inner = expression();
      take(")");
      return inner;
    }
    if (token.type === "|") {
      absDepth++;
      const inner = expression();
      absDepth--;
      take("|");
      return x => Math.abs(inner(x));
    }
    // √ takes the one factor after it: √3x is √3·x, √(x+1) the bracket.
    if (token.type === "√") {
      const inner = powerOf();
      return x => Math.sqrt(inner(x));
    }
    if (token.type === "name") {
      if (token.value === "x") return x => x;
      if (token.value === "pi") return () => Math.PI;
      if (token.value === "e") return () => Math.E;
      const fn = functions[token.value];
      // log_2 x: a base after an underscore.
      let base = null;
      if (token.value === "log" && peek()?.type === "_") {
        position++;
        base = primary();
      }
      // sin^2 x is (sin x)^2.
      let exponent = null;
      if (peek()?.type === "^") {
        position++;
        exponent = unary();
      }
      const inner = argument();
      let value = base ? x => Math.log(inner(x)) / Math.log(base(x)) : x => fn(inner(x));
      if (exponent) {
        const plain = value;
        value = x => power(plain(x), exponent(x));
      }
      return value;
    }
    throw new GraphError("식을 읽지 못했어요.");
  }

  const result = expression();
  if (position < tokens.length) throw new GraphError(tokens[position].type === ")" ? "닫는 괄호가 더 많아요." : "식을 끝까지 읽지 못했어요.");
  return result;
}

// A formula in x, as a function; throws GraphError with a message for the teacher.
export function compileFormula(text) {
  const plain = plainFormula(text);
  if (!plain) throw new GraphError("식이 비어 있어요.");
  if (plain.length > MAX_FORMULA) throw new GraphError(`식은 ${MAX_FORMULA}자까지 쓸 수 있어요.`);
  return parseTokens(tokenize(plain));
}

// A number written as a formula without x: 2, -1.5, π/2, √3.
export function numberValue(text) {
  const plain = plainFormula(text);
  if (/x/i.test(plain.replace(/exp/gi, ""))) throw new GraphError(`'${text}'에는 x를 쓸 수 없어요.`);
  const value = compileFormula(text)(0);
  if (!Number.isFinite(value)) throw new GraphError(`'${text}'는 수가 아니에요.`);
  return value;
}

// --- The spec --------------------------------------------------------------------------------

// Splits at commas outside brackets.
function parts(text) {
  const list = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "(" || char === "{" || char === "[") depth++;
    else if (char === ")" || char === "}" || char === "]") depth--;
    else if (char === "," && depth === 0) {
      list.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  list.push(text.slice(start).trim());
  return list.filter(Boolean);
}

const relation = "(≤|<|≥|>)";
// "0 ≤ x ≤ 2", "x > 1", "x ≤ 3", "-1 < x": the bounds, each with whether it is included.
function parseDomain(text) {
  const value = text.replace(/^\((.*)\)$/, "$1").replace(/<=/g, "≤").replace(/>=/g, "≥").trim();
  let match = new RegExp(`^(.+?)\\s*${relation}\\s*x\\s*${relation}\\s*(.+)$`).exec(value);
  if (match) {
    const [, a, r1, r2, b] = match;
    if ((r1 === "<" || r1 === "≤") && (r2 === "<" || r2 === "≤")) {
      return { min: numberValue(a), minClosed: r1 === "≤", max: numberValue(b), maxClosed: r2 === "≤" };
    }
    if ((r1 === ">" || r1 === "≥") && (r2 === ">" || r2 === "≥")) {
      return { min: numberValue(b), minClosed: r2 === "≥", max: numberValue(a), maxClosed: r1 === "≥" };
    }
    return null;
  }
  match = new RegExp(`^x\\s*${relation}\\s*(.+)$`).exec(value);
  if (match) {
    const [, r, a] = match;
    const bound = numberValue(a);
    return r === ">" || r === "≥" ? { min: bound, minClosed: r === "≥", max: Infinity, maxClosed: false } : { min: -Infinity, minClosed: false, max: bound, maxClosed: r === "≤" };
  }
  match = new RegExp(`^(.+?)\\s*${relation}\\s*x$`).exec(value);
  if (match) {
    const [, a, r] = match;
    const bound = numberValue(a);
    return r === "<" || r === "≤" ? { min: bound, minClosed: r === "≤", max: Infinity, maxClosed: false } : { min: -Infinity, minClosed: false, max: bound, maxClosed: r === "≥" };
  }
  return null;
}

const looksLikeDomain = text => /x/.test(text) && /[<>≤≥]/.test(text);
const stripY = text => text.replace(/^\s*y\s*=\s*/, "");

// Style words after a curve, line or point, between commas or spaces: 점선, 끝점, 보조선, 빈점,
// 위/아래/왼쪽/오른쪽, and 이름 …, x값 …, y값 … which take the rest of their part as text.
const flags = { 점선: "dashed", 끝점: "ends", 보조선: "guides", 빈점: "open" };
const texts = { 이름: ["label", "label"], 라벨: ["label", "label"], x값: ["xText", "guides"], y값: ["yText", "guides"] };
const places = /^(위|아래|왼쪽|오른쪽)$/;
const isOption = word => Boolean(flags[word] || texts[word]) || places.test(word);
function readOptions(list, allowed) {
  const options = {};
  for (const part of list) {
    const words = part.split(/\s+/);
    for (let index = 0; index < words.length; index++) {
      const word = words[index];
      if (flags[word] && allowed.includes(flags[word])) options[flags[word]] = true;
      else if (places.test(word) && allowed.includes("place")) options.place = word;
      else if (texts[word] && allowed.includes(texts[word][1]) && index < words.length - 1 && !isOption(words[index + 1])) {
        // The text runs to the next setting word: x값 a y값 f(a).
        let end = index + 1;
        while (end < words.length && !isOption(words[end])) end++;
        options[texts[word][0]] = words.slice(index + 1, end).join(" ").slice(0, 40);
        if (texts[word][1] === "guides") options.guides = true;
        index = end - 1;
      } else if (texts[word] && allowed.includes(texts[word][1])) throw new GraphError(`'${word}' 뒤에 쓸 글을 적어 주세요.`);
      else throw new GraphError(isOption(word) ? `'${word}'는 이 줄에는 쓸 수 없어요.` : `'${word}'는 알 수 없는 설정이에요.`);
    }
  }
  return options;
}

// A curve's x range, written after a comma or in brackets after the formula: y = x^2 (0 ≤ x ≤ 2).
function curveParts(text) {
  const list = parts(text);
  let formula = list.shift();
  let domain = null;
  const bracketed = /^(.*?)\s*\(([^()]*[<>≤≥][^()]*)\)$/.exec(formula);
  if (bracketed && /x/.test(bracketed[2])) {
    formula = bracketed[1];
    domain = parseDomain(bracketed[2]);
    if (!domain) throw new GraphError("x의 범위를 읽지 못했어요.");
  }
  const at = list.findIndex(looksLikeDomain);
  if (at >= 0) {
    domain = parseDomain(list.splice(at, 1)[0]);
    if (!domain) throw new GraphError("x의 범위를 읽지 못했어요.");
  }
  return { formula, domain, rest: list };
}

const coordinate = /^\(\s*([^()]*(?:\([^()]*\)[^()]*)*?)\s*,\s*([^()]*(?:\([^()]*\)[^()]*)*?)\s*\)/;

// Two ends of a segment: named points (A B, AB, A-B) or coordinates ((0, 0) (2, 3)).
function readEnds(text, points) {
  const ends = [];
  let rest = text.trim();
  while (rest && ends.length < 2) {
    rest = rest.replace(/^[-–,\s]+/, "");
    const pair = coordinate.exec(rest);
    if (pair) {
      ends.push({ x: numberValue(pair[1]), y: numberValue(pair[2]) });
      rest = rest.slice(pair[0].length);
      continue;
    }
    const name = /^([A-Za-z가-힣](?:'|_?\d)?)/.exec(rest);
    if (name && points.has(name[1])) {
      ends.push(points.get(name[1]));
      rest = rest.slice(name[1].length);
      continue;
    }
    throw new GraphError(name ? `점 ${name[1]}을(를) 먼저 적어 주세요.` : "두 점을 (x, y)나 점 이름으로 적어 주세요.");
  }
  if (ends.length < 2) throw new GraphError("두 점을 적어 주세요.");
  return { ends, rest: rest.replace(/^[,\s]+/, "") };
}

// Reads the lines of a ```그래프 fence: the graph's settings, its items and the lines it could not read.
export function parseGraph(source) {
  const graph = { x: null, y: null, grid: false, ticks: false, width: 300, height: null, items: [], errors: [] };
  const points = new Map();
  const lines = String(source ?? "").split("\n").slice(0, MAX_LINES);
  lines.forEach((raw, index) => {
    const line = raw.replace(/，/g, ",").replace(/（/g, "(").replace(/）/g, ")").replace(/：/g, ":").replace(/<=/g, "≤").replace(/>=/g, "≥").trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) return;
    try {
      let match;
      if ((match = /^([xy])\s*(?:범위)?\s*:\s*(.+?)\s*(?:~|,|부터)\s*(.+?)\s*(?:까지)?$/.exec(line)) || (match = /^([xy])\s*범위\s+(.+?)\s*(?:~|,)\s*(.+)$/.exec(line))) {
        const [, axis, a, b] = match;
        const from = numberValue(a), to = numberValue(b);
        if (!(to > from)) throw new GraphError(`${axis}의 범위는 작은 수부터 큰 수로 적어 주세요.`);
        graph[axis] = [from, to];
      } else if (line === "격자" || line === "모눈") graph.grid = true;
      else if (line === "눈금") graph.ticks = true;
      else if ((match = /^(너비|크기|높이)\s*:?\s*(\d+)$/.exec(line))) {
        const size = Math.min(560, Math.max(120, Number(match[2])));
        if (match[1] === "높이") graph.height = size;
        else graph.width = size;
      } else if ((match = /^y\s*=\s*(.+)$/.exec(line))) {
        const { formula, domain, rest } = curveParts(match[1]);
        graph.items.push({ type: "curve", formula, fn: compileFormula(formula), domain, ...readOptions(rest, ["dashed", "label", "ends"]) });
      } else if ((match = /^x\s*=\s*(.+)$/.exec(line))) {
        const [value, ...rest] = parts(match[1]);
        graph.items.push({ type: "vertical", x: numberValue(value), ...readOptions(rest, ["dashed", "label"]) });
      } else if ((match = /^(점|빈점|●|○)\s*([A-Za-z가-힣](?:'|_?\d)?)?\s*(\(.*)$/.exec(line))) {
        const [, kind, name, rest] = match;
        const pair = coordinate.exec(rest);
        if (!pair) throw new GraphError("점은 점 A(1, 2)처럼 적어 주세요.");
        const point = { type: "point", name: name ?? "", x: numberValue(pair[1]), y: numberValue(pair[2]) };
        const after = rest.slice(pair[0].length).replace(/^[,\s]+/, "");
        Object.assign(point, readOptions(after ? parts(after) : [], ["open", "guides", "place"]));
        if (kind === "빈점" || kind === "○") point.open = true;
        if (point.name) points.set(point.name, point);
        graph.items.push(point);
      } else if ((match = /^(선분|직선)\s+(.+)$/.exec(line))) {
        const { ends, rest } = readEnds(match[2], points);
        if (ends[0].x === ends[1].x && ends[0].y === ends[1].y) throw new GraphError("두 점이 같아요.");
        graph.items.push({ type: match[1] === "선분" ? "segment" : "line", ends, ...readOptions(parts(rest), ["dashed", "label"]) });
      } else if ((match = /^원\s*(?:중심)?\s*(\(.*)$/.exec(line))) {
        const pair = coordinate.exec(match[1]);
        if (!pair) throw new GraphError("원은 원 (0, 0), 2처럼 중심과 반지름을 적어 주세요.");
        const [radius, ...rest] = parts(match[1].slice(pair[0].length).replace(/^[,\s]+/, "").replace(/^반지름\s*/, ""));
        const r = radius === undefined ? NaN : numberValue(radius);
        if (!(r > 0)) throw new GraphError("원의 반지름을 0보다 크게 적어 주세요.");
        graph.items.push({ type: "circle", cx: numberValue(pair[1]), cy: numberValue(pair[2]), r, ...readOptions(rest, ["dashed"]) });
      } else if ((match = /^(색칠|넓이)\s+(.+)$/.exec(line))) {
        const list = parts(match[2]);
        const domainIndex = list.findIndex(looksLikeDomain);
        const domain = domainIndex >= 0 ? parseDomain(list.splice(domainIndex, 1)[0]) : null;
        if (domainIndex >= 0 && !domain) throw new GraphError("x의 범위를 읽지 못했어요.");
        if (!list.length || list.length > 2 || list.some(looksLikeDomain)) throw new GraphError("색칠은 색칠 x^2, 0, 0 ≤ x ≤ 2처럼 두 식과 x의 범위를 적어 주세요.");
        graph.items.push({ type: "shade", upper: compileFormula(stripY(list[0])), lower: compileFormula(list[1] ? stripY(list[1]) : "0"), domain });
      } else if ((match = /^(글자|글씨|라벨)\s*(\(.*)$/.exec(line))) {
        const pair = coordinate.exec(match[2]);
        const text = pair ? match[2].slice(pair[0].length).trim() : "";
        if (!pair || !text) throw new GraphError("글자는 글자 (1, 2) y=f(x)처럼 자리와 글을 적어 주세요.");
        graph.items.push({ type: "text", x: numberValue(pair[1]), y: numberValue(pair[2]), text: text.slice(0, 40) });
      } else throw new GraphError("읽지 못한 줄이에요.");
    } catch (error) {
      if (!(error instanceof GraphError)) throw error;
      graph.errors.push({ line: index + 1, text: raw.trim(), message: error.message });
    }
  });
  return graph;
}

// The ```그래프 fence a caret is in, if any: where it starts and ends in the text, and its lines.
export function graphBlockAt(text, caret) {
  for (const match of String(text).matchAll(/```(?:그래프|graph)[ \t]*\n([\s\S]*?)```/g)) {
    const start = match.index, end = match.index + match[0].length;
    if (caret >= start && caret <= end) return { start, end, source: match[1].replace(/\n$/, "") };
  }
  return null;
}

// --- Drawing ---------------------------------------------------------------------------------

const escapeXml = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
const round = value => Math.round(value * 100) / 100;

// A label set as in a formula: letters in italic, numbers and signs upright (y=f(x), A, -1, 2a).
// A label set as on paper: letters in italic, but sin, cos, tan, log and ln upright; what follows ^ is
// raised and what follows _ lowered, smaller ("y=x^2-2x", "y=2^{x+1}", "y=log_2 x"): one character,
// a signed number, or what is in braces or brackets.
const scriptPattern = /([\^_])(?:\{([^{}]*)\}|\(([^()]*)\)|([−+]?\d+(?:\.\d+)?|[−+]?[^\s^_{}()]))/g;

function labelText(text, size) {
  const source = String(text).replace(/-/g, "−");
  const runs = part => (part.match(/[A-Za-z]+|[^A-Za-z]+/g) ?? []).map(run => /[A-Za-z]/.test(run) && !/^(sin|cos|tan|log|ln)$/.test(run)
    ? `<tspan font-style="italic">${escapeXml(run)}</tspan>` : `<tspan>${escapeXml(run)}</tspan>`).join("");
  const pieces = [];
  let at = 0;
  for (const match of source.matchAll(scriptPattern)) {
    const script = match[2] ?? match[3] ?? match[4];
    if (!script) continue;
    if (match.index > at) pieces.push({ text: source.slice(at, match.index), rise: 0 });
    pieces.push({ text: script, rise: match[1] === "^" ? 1 : -1 });
    at = match.index + match[0].length;
  }
  if (at < source.length) pieces.push({ text: source.slice(at), rise: 0 });
  // Each piece moves the baseline from where the one before left it.
  let level = 0;
  return pieces.map(({ text: part, rise }) => {
    const offset = rise > 0 ? -.4 * size : rise < 0 ? .25 * size : 0;
    const dy = round(offset - level);
    level = offset;
    if (!dy && !rise) return runs(part);
    return `<tspan${dy ? ` dy="${dy}"` : ""}${rise ? ` font-size="${round(size * .7)}"` : ""}>${runs(part)}</tspan>`;
  }).join("");
}

const numberText = value => {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded).replace("-", "−");
};

function niceStep(span, count) {
  const raw = span / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / magnitude;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * magnitude;
}

// The range left out: around the points, the domains and the curves, with the origin in sight.
function autoRanges(graph) {
  let x = graph.x;
  if (!x) {
    const values = [0];
    for (const item of graph.items) {
      if (item.type === "point" || item.type === "text") values.push(item.x);
      if (item.type === "vertical") values.push(item.x);
      if (item.type === "circle") values.push(item.cx - item.r, item.cx + item.r);
      if (item.type === "segment" || item.type === "line") values.push(...item.ends.map(end => end.x));
      for (const bound of [item.domain?.min, item.domain?.max]) if (Number.isFinite(bound)) values.push(bound);
    }
    const min = Math.min(...values), max = Math.max(...values);
    x = max - min < 1e-9 ? [-5, 5] : [min - (max - min) * .15, max + (max - min) * .15];
    if (values.length === 1) x = [-5, 5];
  }
  let y = graph.y;
  if (!y) {
    const values = [0];
    for (const item of graph.items) {
      if (item.type === "point" || item.type === "text") values.push(item.y);
      if (item.type === "circle") values.push(item.cy - item.r, item.cy + item.r);
      if (item.type === "segment" || item.type === "line") values.push(...item.ends.map(end => end.y));
      if (item.type === "curve") {
        const samples = [];
        const from = Math.max(x[0], item.domain?.min ?? -Infinity), to = Math.min(x[1], item.domain?.max ?? Infinity);
        for (let step = 0; step <= 200 && to > from; step++) {
          const value = item.fn(from + (to - from) * step / 200);
          if (Number.isFinite(value)) samples.push(value);
        }
        samples.sort((a, b) => a - b);
        // A curve that runs off (1/x near 0) does not stretch the range: its middle 90% counts.
        if (samples.length) values.push(samples[Math.floor(samples.length * .05)], samples[Math.ceil(samples.length * .95) - 1]);
      }
    }
    const min = Math.min(...values), max = Math.max(...values);
    y = max - min < 1e-9 ? [-5, 5] : [min - (max - min) * .15, max + (max - min) * .15];
  }
  return { x, y };
}

// The SVG for a ```그래프 fence (its text, or a parsed graph). Lines it could not read are left out.
const drawn = new Map();
export function graphSvg(source) {
  if (typeof source !== "string") return drawGraph(source);
  // A screen redraws its text often; the same graph is drawn once.
  let svg = drawn.get(source);
  if (svg === undefined) {
    svg = drawGraph(parseGraph(source));
    if (drawn.size > 100) drawn.delete(drawn.keys().next().value);
    drawn.set(source, svg);
  }
  return svg;
}

// Roughly how wide a label is, in the graph's units: enough to keep labels off curves and each other.
// Measured for the widest face a device may set it in (a Korean font's Latin letters, where Times New
// Roman is missing), with room for an italic letter's overhang at the end.
const textWidth = (text, size) => [...String(text)].reduce((sum, char) => sum + size * (
  /[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(char) ? 1 : /[()|,.'\s]/.test(char) ? .36 : /[=+<>−-]/.test(char) ? .64 : /[{}^_]/.test(char) ? .2 : .6), 0)
  + (/[A-Za-z]$/.test(String(text)) ? size * .12 : 0);

// Where a name may go around its point or a curve's end, the first spots preferred: [dx, dy, anchor].
const pointSpots = [[6, -6, "start"], [-6, -6, "end"], [6, 15, "start"], [-6, 15, "end"], [0, -9, "middle"], [0, 18, "middle"], [9, 4, "start"], [-9, 4, "end"]];
const originSpots = [[-4, 13, "end"], [4, 13, "start"], [-4, -5, "end"], [4, -5, "start"]];
const placeSpots = { 위: [0, -9, "middle"], 아래: [0, 18, "middle"], 왼쪽: [-8, 4, "end"], 오른쪽: [8, 4, "start"] };
const curveSpots = [[6, 13, "start"], [-6, 13, "end"], [6, -6, "start"], [-6, -6, "end"], [10, 4, "start"], [-10, 4, "end"], [6, 26, "start"], [-6, 26, "end"], [16, 13, "start"], [-16, 13, "end"]];

function drawGraph(graph) {
  let { x: [xMin, xMax], y: [yMin, yMax] } = autoRanges(graph);
  // x and y on the same scale, as on paper (a circle stays round): a very flat or tall picture is
  // evened out by widening a range the teacher left out. Ranges they set, or a set height, are kept.
  if (!graph.height) {
    const ratio = (yMax - yMin) / (xMax - xMin);
    if (ratio < .45 && !graph.y) {
      const middle = (yMin + yMax) / 2, half = (xMax - xMin) * .45 / 2;
      [yMin, yMax] = [middle - half, middle + half];
    } else if (ratio > 1.3 && !graph.x) {
      const middle = (xMin + xMax) / 2, half = (yMax - yMin) / 1.3 / 2;
      [xMin, xMax] = [middle - half, middle + half];
    }
  }
  const margin = { left: 14, right: 22, top: 20, bottom: 18 };
  const plotWidth = graph.width - margin.left - margin.right;
  const natural = plotWidth * (yMax - yMin) / (xMax - xMin);
  const plotHeight = graph.height ? graph.height - margin.top - margin.bottom : Math.min(plotWidth * 1.3, Math.max(plotWidth * .45, natural));
  const width = graph.width, height = round(plotHeight + margin.top + margin.bottom);
  const sx = value => margin.left + (value - xMin) / (xMax - xMin) * plotWidth;
  const sy = value => margin.top + (yMax - value) / (yMax - yMin) * plotHeight;
  const top = margin.top, bottom = margin.top + plotHeight, left = margin.left, right = margin.left + plotWidth;
  const inside = (px, py) => px >= left - .5 && px <= right + .5 && py >= top - .5 && py <= bottom + .5;
  const xAxis = yMin <= 0 && yMax >= 0 ? sy(0) : null;
  const yAxis = xMin <= 0 && xMax >= 0 ? sx(0) : null;
  const font = `font-family="'QB Symbols', 'Times New Roman', 'Noto Serif KR', 'Noto Serif CJK KR', serif"`;
  const back = [], clipped = [], ticks = [], dots = [], labels = [];
  const dash = item => item.dashed ? ` stroke-dasharray="4 3" stroke-width="1"` : ` stroke-width="1.5"`;

  // What labels keep clear of: the drawn lines as points a couple of units apart, and labels already set.
  const obstacles = [];
  const taken = [];
  const avoid = (px, py) => { if (inside(px, py)) obstacles.push([px, py]); };
  const avoidLine = (x1, y1, x2, y2) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2));
    for (let step = 0; step <= steps; step++) avoid(x1 + (x2 - x1) * step / steps, y1 + (y2 - y1) * step / steps);
  };
  const avoidRun = run => {
    let last = null;
    for (const point of run) {
      if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < 2) continue;
      avoid(point[0], point[1]);
      last = point;
    }
  };
  const boxOf = (px, py, text, size, anchor) => {
    const wide = textWidth(text, size);
    const x1 = anchor === "end" ? px - wide : anchor === "middle" ? px - wide / 2 : px;
    // A raised part (y=2^x) reaches higher, a lowered one (log_2 x) lower.
    const raised = /\^/.test(text), lowered = /_/.test(text);
    return { x1, x2: x1 + wide, y1: py - size * (raised ? 1.08 : .78), y2: py + size * (lowered ? .5 : .26) };
  };
  // `upright`: a point's name and the origin O stay upright, as printed papers set them (A, B, O).
  const textOf = (px, py, text, size, anchor, upright) => `<text x="${round(px)}" y="${round(py)}"${anchor === "start" ? "" : ` text-anchor="${anchor}"`} font-size="${size}">${upright ? escapeXml(String(text).replace(/-/g, "−")) : labelText(text, size)}</text>`;
  // A label in a set place: ticks, values on the axes, x, y and O, text the teacher placed.
  const fixed = (px, py, text, size, anchor = "start", upright = false) => {
    taken.push(boxOf(px, py, text, size, anchor));
    labels.push(textOf(px, py, text, size, anchor, upright));
  };
  // A name that goes wherever around (px, py) it crosses the least, once everything is drawn.
  const loose = [];
  const name = (px, py, text, size, spots, upright = false) => loose.push({ px, py, text, size, spots, upright });
  const crossing = box => {
    let value = 0;
    for (const [px, py] of obstacles) if (px > box.x1 - 1.5 && px < box.x2 + 1.5 && py > box.y1 - 1.5 && py < box.y2 + 1.5) value++;
    for (const other of taken) {
      const across = Math.min(box.x2, other.x2) - Math.max(box.x1, other.x1) + 2, down = Math.min(box.y2, other.y2) - Math.max(box.y1, other.y1) + 2;
      if (across > 0 && down > 0) value += 20 + across * down / 4;
    }
    if (box.x1 < 1 || box.x2 > width - 1 || box.y1 < 1 || box.y2 > height - 1) value += 40;
    return value;
  };

  // Grid and ticks.
  if (graph.grid || graph.ticks) {
    let step = niceStep(xMax - xMin, Math.max(3, Math.round(plotWidth / 40)));
    for (let value = Math.ceil(xMin / step) * step; value <= xMax + 1e-9; value += step) {
      const px = round(sx(value));
      if (graph.grid) back.push(`<line x1="${px}" y1="${top}" x2="${px}" y2="${round(bottom)}" stroke="currentColor" stroke-opacity=".16" stroke-width=".8"/>`);
      if (graph.ticks && xAxis !== null && Math.abs(value) > step / 2) {
        ticks.push(`<line x1="${px}" y1="${round(xAxis - 3)}" x2="${px}" y2="${round(xAxis + 3)}" stroke="currentColor" stroke-width="1"/>`);
        fixed(px, xAxis + 14, numberText(value), 11, "middle");
      }
    }
    step = niceStep(yMax - yMin, Math.max(3, Math.round(plotHeight / 34)));
    for (let value = Math.ceil(yMin / step) * step; value <= yMax + 1e-9; value += step) {
      const py = round(sy(value));
      if (graph.grid) back.push(`<line x1="${left}" y1="${py}" x2="${round(right)}" y2="${py}" stroke="currentColor" stroke-opacity=".16" stroke-width=".8"/>`);
      if (graph.ticks && yAxis !== null && Math.abs(value) > step / 2) {
        ticks.push(`<line x1="${round(yAxis - 3)}" y1="${py}" x2="${round(yAxis + 3)}" y2="${py}" stroke="currentColor" stroke-width="1"/>`);
        fixed(yAxis - 6, py + 4, numberText(value), 11, "end");
      }
    }
  }

  // A curve sampled across its part of the view, broken where it is undefined or jumps (1/x, tan x).
  const samplesOf = (fn, from, to) => {
    const runs = [];
    let run = [];
    const count = Math.max(240, Math.round(plotWidth * 2));
    let previous = null;
    for (let step = 0; step <= count; step++) {
      const xValue = from + (to - from) * step / count;
      const yValue = fn(xValue);
      const py = Number.isFinite(yValue) ? sy(yValue) : NaN;
      const jump = previous !== null && Number.isFinite(py) && Number.isFinite(previous)
        && ((previous < top - plotHeight && py > bottom + plotHeight) || (previous > bottom + plotHeight && py < top - plotHeight) || Math.abs(py - previous) > plotHeight * 4);
      if (!Number.isFinite(py) || jump) {
        if (run.length > 1) runs.push(run);
        run = [];
      }
      if (Number.isFinite(py)) run.push([sx(xValue), Math.max(top - plotHeight * 2, Math.min(bottom + plotHeight * 2, py))]);
      previous = py;
    }
    if (run.length > 1) runs.push(run);
    return runs;
  };
  const pathOf = run => "M" + run.map(([px, py]) => `${round(px)} ${round(py)}`).join("L");
  const viewFrom = domain => Math.max(xMin - (xMax - xMin) * .02, domain?.min ?? -Infinity);
  const viewTo = domain => Math.min(xMax + (xMax - xMin) * .02, domain?.max ?? Infinity);

  const drawPoint = (px, py, hollow) => {
    for (const [dx, dy] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]]) avoid(px + dx, py + dy);
    dots.push(hollow
      ? `<circle cx="${round(px)}" cy="${round(py)}" r="3" style="fill: var(--qb-graph-paper, #fff)" stroke="currentColor" stroke-width="1.2"/>`
      : `<circle cx="${round(px)}" cy="${round(py)}" r="3" fill="currentColor"/>`);
  };
  const lineAcross = (a, b) => {
    if (a.x === b.x) return [sx(a.x), top, sx(a.x), bottom];
    const slope = (b.y - a.y) / (b.x - a.x);
    const at = value => a.y + slope * (value - a.x);
    return [sx(xMin), sy(at(xMin)), sx(xMax), sy(at(xMax))];
  };

  for (const item of graph.items) {
    if (item.type === "shade") {
      const from = viewFrom(item.domain), to = viewTo(item.domain);
      if (!(to > from)) continue;
      const upper = [], lower = [];
      const count = 160;
      for (let step = 0; step <= count; step++) {
        const xValue = from + (to - from) * step / count;
        const a = item.upper(xValue), b = item.lower(xValue);
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        upper.push([sx(xValue), Math.max(top - plotHeight, Math.min(bottom + plotHeight, sy(a)))]);
        lower.push([sx(xValue), Math.max(top - plotHeight, Math.min(bottom + plotHeight, sy(b)))]);
      }
      if (upper.length > 1) clipped.unshift(`<path d="${pathOf([...upper, ...lower.reverse()])}Z" fill="currentColor" fill-opacity=".16" stroke="none"/>`);
    } else if (item.type === "curve") {
      const from = viewFrom(item.domain), to = viewTo(item.domain);
      if (!(to > from)) continue;
      const runs = samplesOf(item.fn, from, to);
      for (const run of runs) {
        clipped.push(`<path d="${pathOf(run)}" fill="none" stroke="currentColor"${dash(item)} stroke-linejoin="round" stroke-linecap="round"/>`);
        avoidRun(run);
      }
      if (item.ends && item.domain) {
        for (const [bound, closed] of [[item.domain.min, item.domain.minClosed], [item.domain.max, item.domain.maxClosed]]) {
          const value = Number.isFinite(bound) ? item.fn(bound) : NaN;
          if (Number.isFinite(value) && inside(sx(bound), sy(value))) drawPoint(sx(bound), sy(value), !closed);
        }
      }
      if (item.label) {
        // Beside the curve's last visible point, where it reaches the edge or its range ends.
        const end = runs.flat().filter(([px, py]) => inside(px, py)).at(-1);
        if (end) name(end[0], end[1], item.label, 13, curveSpots);
      }
    } else if (item.type === "vertical") {
      if (item.x < xMin || item.x > xMax) continue;
      const px = sx(item.x);
      clipped.push(`<line x1="${round(px)}" y1="${top}" x2="${round(px)}" y2="${round(bottom)}" stroke="currentColor"${dash(item)}/>`);
      avoidLine(px, top, px, bottom);
      if (item.label) name(px, top, item.label, 13, [[4, 11, "start"], [-4, 11, "end"], [4, 24, "start"], [-4, 24, "end"]]);
    } else if (item.type === "segment" || item.type === "line") {
      const [x1, y1, x2, y2] = item.type === "segment" ? [sx(item.ends[0].x), sy(item.ends[0].y), sx(item.ends[1].x), sy(item.ends[1].y)] : lineAcross(...item.ends);
      clipped.push(`<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" stroke="currentColor"${dash(item)} stroke-linecap="round"/>`);
      const before = obstacles.length;
      avoidLine(x1, y1, x2, y2);
      if (item.label) {
        // A line is named where it leaves the view on the right, a segment at its middle.
        const seen = obstacles.slice(before).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
        const at = item.type === "segment" ? seen[Math.floor(seen.length / 2)] : seen.at(-1);
        if (at) name(at[0], at[1], item.label, 13, item.type === "segment" ? pointSpots : curveSpots);
      }
    } else if (item.type === "circle") {
      const rx = item.r / (xMax - xMin) * plotWidth, ry = item.r / (yMax - yMin) * plotHeight;
      const cx = sx(item.cx), cy = sy(item.cy);
      clipped.push(`<ellipse cx="${round(cx)}" cy="${round(cy)}" rx="${round(rx)}" ry="${round(ry)}" fill="none" stroke="currentColor"${dash(item)}/>`);
      const steps = Math.max(24, Math.ceil(Math.PI * (rx + ry)));
      for (let step = 0; step < steps; step++) avoid(cx + rx * Math.cos(2 * Math.PI * step / steps), cy + ry * Math.sin(2 * Math.PI * step / steps));
    } else if (item.type === "point") {
      const px = sx(item.x), py = sy(item.y);
      if (!inside(px, py)) continue;
      if (item.guides) {
        if (xAxis !== null && Math.abs(py - xAxis) > 1) {
          clipped.push(`<line x1="${round(px)}" y1="${round(py)}" x2="${round(px)}" y2="${round(xAxis)}" stroke="currentColor" stroke-width="1" stroke-dasharray="3 3"/>`);
          avoidLine(px, py, px, xAxis);
        }
        if (yAxis !== null && Math.abs(px - yAxis) > 1) {
          clipped.push(`<line x1="${round(px)}" y1="${round(py)}" x2="${round(yAxis)}" y2="${round(py)}" stroke="currentColor" stroke-width="1" stroke-dasharray="3 3"/>`);
          avoidLine(px, py, yAxis, py);
        }
        // The values on the axes: below the x-axis (above it for a point under it), beside the y-axis away from the point.
        if (xAxis !== null && Math.abs(px - (yAxis ?? -99)) > 1) fixed(px, xAxis + (py <= xAxis ? 14 : -5), item.xText ?? numberText(item.x), 12, "middle");
        if (yAxis !== null && Math.abs(py - (xAxis ?? -99)) > 1) fixed(yAxis + (px >= yAxis ? -5 : 5), py + 4, item.yText ?? numberText(item.y), 12, px >= yAxis ? "end" : "start");
      }
      drawPoint(px, py, item.open);
      if (item.name) name(px, py, item.name, 13, item.place ? [placeSpots[item.place]] : pointSpots, true);
    } else if (item.type === "text") {
      fixed(sx(item.x), sy(item.y), item.text, 13, "middle");
    }
  }

  // Axes with arrows, their names and the origin, as on a printed paper.
  const axes = [];
  if (xAxis !== null) {
    const y0 = round(xAxis);
    axes.push(`<line x1="${left - 4}" y1="${y0}" x2="${round(right + 8)}" y2="${y0}" stroke="currentColor" stroke-width="1"/>`);
    axes.push(`<path d="M${round(right + 12)} ${y0}l-7 -3v6z" fill="currentColor"/>`);
    avoidLine(left, xAxis, right, xAxis);
    for (let px = right; px <= right + 12; px += 2) obstacles.push([px, xAxis - 2], [px, xAxis + 2]);
    fixed(right + 15, xAxis + 4, "x", 13);
  }
  if (yAxis !== null) {
    const x0 = round(yAxis);
    axes.push(`<line x1="${x0}" y1="${round(bottom + 4)}" x2="${x0}" y2="${top - 8}" stroke="currentColor" stroke-width="1"/>`);
    axes.push(`<path d="M${x0} ${top - 12}l-3 7h6z" fill="currentColor"/>`);
    avoidLine(yAxis, top, yAxis, bottom);
    for (let py = top - 12; py <= top; py += 2) obstacles.push([yAxis - 2, py], [yAxis + 2, py]);
    fixed(yAxis + 6, top - 6, "y", 13);
  }
  // The origin O goes below and to the left of it, as on paper, unless a line passes there.
  if (xAxis !== null && yAxis !== null) name(yAxis, xAxis, "O", 13, originSpots, true);

  // Names last, each in the spot that crosses the fewest lines and labels.
  for (const { px, py, text, size, spots, upright } of loose) {
    let best = null;
    spots.forEach(([dx, dy, anchor], index) => {
      const box = boxOf(px + dx, py + dy, text, size, anchor);
      const score = crossing(box) + index * .5;
      if (!best || score < best.score) best = { score, box, x: px + dx, y: py + dy, anchor };
    });
    taken.push(best.box);
    labels.push(textOf(best.x, best.y, text, size, best.anchor, upright));
  }

  const plotClip = `<svg x="${left}" y="${top}" width="${round(plotWidth)}" height="${round(plotHeight)}" viewBox="${left} ${top} ${round(plotWidth)} ${round(plotHeight)}" overflow="hidden">${back.join("")}${clipped.join("")}</svg>`;
  // Labels sit on a rim of the paper's colour, so a line passing under one leaves a small gap.
  const text = `<g style="stroke: var(--qb-graph-paper, #fff)" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${labels.join("")}</g>`;
  // A name that does not fit beside the drawing (a long curve name, a point at the edge) widens the
  // picture to take it in. A letter only just past the edge, in a wider face than the estimate (x by
  // its arrow), is drawn past it instead of being cut, as the picture lets its text overflow.
  const view = { x1: 0, y1: 0, x2: width, y2: height };
  for (const box of taken) {
    if (box.x1 < -3) view.x1 = Math.min(view.x1, box.x1 - 2);
    if (box.y1 < -3) view.y1 = Math.min(view.y1, box.y1 - 2);
    if (box.x2 > width + 3) view.x2 = Math.max(view.x2, box.x2 + 2);
    if (box.y2 > height + 3) view.y2 = Math.max(view.y2, box.y2 + 2);
  }
  const viewWidth = round(view.x2 - view.x1), viewHeight = round(view.y2 - view.y1);
  // Sized in em, so the graph grows with the text size (and pen strokes, stored in em, stay on it).
  return `<svg xmlns="http://www.w3.org/2000/svg" class="qb-graph" viewBox="${round(view.x1)} ${round(view.y1)} ${viewWidth} ${viewHeight}" width="${viewWidth}" height="${viewHeight}" style="width: ${round(viewWidth / 16)}em; max-width: 100%; height: auto; overflow: visible" role="img" aria-label="그래프" ${font} fill="currentColor">`
    + plotClip + axes.join("") + ticks.join("") + text + dots.join("") + "</svg>";
}
