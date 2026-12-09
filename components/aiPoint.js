// [[보기:인용]] from the AI helper: finds the quoted words on the page and marks them with a
// highlighter, the way a teacher points at a line of the passage. The AI copies the text as it
// reads it rather than as it is laid out, so only letters, digits and symbols are compared, folded
// alike on both sides (spacing, punctuation, markup and case are ignored). A formula is matched
// by its TeX, which the page keeps beside each one, so "$A\cap B$" and "A∩B" both find it.
// A quote that is a little off (a word changed, a label the page draws with CSS) still finds its
// place; "A … B" marks from A to B. The chat itself and hidden text are never searched.
// The mark does not stay: it fades after a few seconds, and goes at once with a click or tap on
// the page, Escape, or a second press of the same button.

const HIGHLIGHT = "qb-ai-point";
const FADING = "qb-ai-point-fading";
const SHOWN_FOR = 8000;
const FADES_FOR = 1200;
export const POINT_EVENT = "qb-ai-point-change";
const skipped = ".qb-ai-panel, .qb-ai-launcher, script, style, noscript, template, textarea, select, .qb-visually-hidden, .katex-mathml, [aria-hidden='true'], [hidden]";
let timers = [];
let marked = null;
let current = null;

// --- Folding: what a quote and the page are compared by ------------------------------------

const kept = /[\p{L}\p{N}\p{S}]/u;
// Symbols that are markup or spelled many ways (x^2, $…$, |x|, a minus sign or a hyphen).
const dropped = /[`^$|∣¦⁄∶−]/u;
const folds = { "≦": "≤", "⩽": "≤", "≧": "≥", "⩾": "≥", "∘": "°", "∼": "~", "⟶": "→", "⟹": "⇒", "⟸": "⇐", "⟺": "⇔", "▵": "△", "∆": "δ" };
const foldCache = new Map();

// One character as it is compared: NFKC (① → 1, ㄱ and ㉠ alike, x² → x2, ℝ → R), lower case,
// and nothing at all for spacing and punctuation.
function fold(char) {
  let out = foldCache.get(char);
  if (out !== undefined) return out;
  out = "";
  for (const letter of char.normalize("NFKC").toLocaleLowerCase()) {
    const folded = folds[letter] ?? letter;
    if (kept.test(folded) && !dropped.test(folded)) out += folded;
  }
  foldCache.set(char, out);
  return out;
}

export const foldText = text => Array.from(String(text ?? ""), fold).join("");

const symbols = {
  cap: "∩", cup: "∪", le: "≤", leq: "≤", leqq: "≤", leqslant: "≤", ge: "≥", geq: "≥", geqq: "≥", geqslant: "≥",
  ne: "≠", neq: "≠", lt: "<", gt: ">", times: "×", div: "÷", pm: "±", mp: "∓", approx: "≈", equiv: "≡",
  sim: "~", propto: "∝", infty: "∞", in: "∈", notin: "∉", ni: "∋", subset: "⊂", subseteq: "⊆", subsetneq: "⊊",
  supset: "⊃", supseteq: "⊇", emptyset: "∅", varnothing: "∅", to: "→", rightarrow: "→", longrightarrow: "→",
  gets: "←", leftarrow: "←", Rightarrow: "⇒", implies: "⇒", Longrightarrow: "⇒", Leftarrow: "⇐",
  Leftrightarrow: "⇔", iff: "⇔", leftrightarrow: "↔", angle: "∠", triangle: "△", perp: "⊥", parallel: "∥",
  circ: "°", degree: "°", sum: "∑", prod: "∏", int: "∫", oint: "∮", partial: "∂", nabla: "∇", forall: "∀",
  exists: "∃", neg: "¬", lnot: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨", square: "□", frown: "⌒",
  sqrt: "√", therefore: "∴", because: "∵", cong: "≅", simeq: "≃", odot: "⊙", oplus: "⊕", otimes: "⊗",
  setminus: "∖", aleph: "ℵ", hbar: "ℏ", ell: "ℓ",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", vartheta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π",
  varpi: "π", rho: "ρ", varrho: "ρ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ",
  varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ",
  Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};
// Commands set as their own name (sin x shows "sin").
const named = new Set(["sin", "cos", "tan", "sec", "csc", "cot", "arcsin", "arccos", "arctan", "sinh", "cosh",
  "tanh", "log", "ln", "lg", "exp", "lim", "max", "min", "sup", "inf", "det", "dim", "ker", "deg", "gcd", "lcm",
  "arg", "mod", "bmod", "pmod", "Pr"]);
// Commands that only lay a formula out; outside a formula they still show nothing.
const layout = new Set(["frac", "dfrac", "tfrac", "cfrac", "binom", "dbinom", "tbinom", "left", "right", "middle", "big",
  "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "text", "textrm", "textbf", "textit", "mathrm", "mathbf",
  "mathit", "mathbb", "mathcal", "mathsf", "mathtt", "boldsymbol", "operatorname", "displaystyle", "textstyle",
  "scriptstyle", "overline", "underline", "overrightarrow", "overleftarrow", "overleftrightarrow", "vec", "hat",
  "bar", "dot", "ddot", "tilde", "widehat", "widetilde", "overset", "underset", "stackrel", "boxed", "cdot", "cdots",
  "ldots", "dots", "vdots", "ddots", "quad", "qquad", "limits", "nolimits", "prime", "not", "mathring", "phantom"]);
const command = /\\(?:(?:begin|end|color|textcolor|label|tag)\s*\{[^{}]*\}|([A-Za-z]+)|.)/g;
const bareCommand = /\\([A-Za-z]+)/y;

// What a TeX command shows: a symbol, a function's name, or nothing. `loose` is for text outside
// a formula, where an unknown \word is more likely a path or code than TeX, and keeps its letters.
const commandText = (name, loose) => symbols[name] ?? (named.has(name) ? name : loose && !layout.has(name) ? name : "");

// A formula's TeX as the letters it shows: \frac{1}{2} → 12, A\cap B → A∩B, \overline{AB} → AB.
// Commands that only lay out (\left, \text, \displaystyle) leave just what they hold.
export function mathText(tex) {
  return String(tex ?? "").replace(command, (_, name) => name ? commandText(name, false) : "");
}

// The quote with its formulas ($…$, $$…$$, \(…\)) read as the page's are, and any bare \cap or
// \frac outside them too.
function quoteText(quote) {
  return String(quote ?? "")
    .replace(/\$\$([^$]+)\$\$|\$([^$]+)\$|\\\((.+?)\\\)/g, (_, display, inline, bracket) => mathText(display ?? inline ?? bracket))
    .replace(/\\([A-Za-z]+)/g, (_, name) => commandText(name, true));
}

const ellipsis = /…|⋯|‥|\.{2,}|·{3,}|ㆍ{3,}/u;

// The quote, folded, in the parts an ellipsis leaves ("A … B" → A and B).
export function quoteParts(quote) {
  return quoteText(quote).split(ellipsis).map(foldText).filter(part => part.length >= 2);
}

// --- Finding: where a folded quote sits in the folded page ---------------------------------

const MAX_QUOTE = 160;
const CANDIDATES = 24;
const REACH = 400;

// Keeps the best of overlapping spans: `spans` are [start, end, cost], best first.
function apart(spans) {
  const chosen = [];
  for (const span of spans) {
    if (chosen.length >= CANDIDATES) break;
    if (!chosen.some(([start, end]) => span[0] < end && start < span[1])) chosen.push(span);
  }
  return chosen;
}

// Places in `text` that read nearly as `quote`, best first: an approximate substring search
// (Sellers), allowing about one letter in four to differ, go missing or come in between.
function nearby(text, quote) {
  const length = quote.length;
  const limit = length < 5 ? 0 : Math.floor(length / 4);
  if (!limit) return [];
  let cost = new Int32Array(length + 1);
  let from = new Int32Array(length + 1);
  let nextCost = new Int32Array(length + 1);
  let nextFrom = new Int32Array(length + 1);
  for (let i = 0; i <= length; i += 1) cost[i] = i;
  const found = [];
  for (let j = 1; j <= text.length; j += 1) {
    const letter = text[j - 1];
    nextCost[0] = 0;
    nextFrom[0] = j;
    for (let i = 1; i <= length; i += 1) {
      let best = cost[i - 1] + (quote[i - 1] === letter ? 0 : 1);
      let start = from[i - 1];
      if (nextCost[i - 1] + 1 < best) {
        best = nextCost[i - 1] + 1;
        start = nextFrom[i - 1];
      }
      if (cost[i] + 1 < best) {
        best = cost[i] + 1;
        start = from[i];
      }
      nextCost[i] = best;
      nextFrom[i] = start;
    }
    if (nextCost[length] <= limit && nextCost[length] > 0) found.push([nextFrom[length], j, nextCost[length]]);
    [cost, nextCost] = [nextCost, cost];
    [from, nextFrom] = [nextFrom, from];
  }
  return apart(found.sort((a, b) => a[2] - b[2] || a[0] - b[0]));
}

// Where `quote` is in `text`: as written first, then nearly.
function* places(text, quote) {
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) yield [at, at + quote.length, 0];
  yield* nearby(text, quote);
}

// The longest runs `text` and `quote` share, at least `minimum` letters, longest first.
function sharedRuns(text, quote, minimum) {
  let run = new Int32Array(quote.length + 1);
  let next = new Int32Array(quote.length + 1);
  const found = [];
  for (let j = 1; j <= text.length; j += 1) {
    for (let i = 1; i <= quote.length; i += 1) {
      next[i] = quote[i - 1] === text[j - 1] ? run[i - 1] + 1 : 0;
      const ends = i === quote.length || j === text.length || quote[i] !== text[j];
      if (next[i] >= minimum && ends) found.push([j - next[i], j, quote.length - next[i]]);
    }
    [run, next] = [next, run];
  }
  return apart(found.sort((a, b) => a[2] - b[2] || a[0] - b[0]));
}

// The best shown place for `quote` in `text` (both folded by the rules above), as
// {start, end, cost}: cost 0 is the quote as written, more is a near match, and a quote that
// runs on past what the page shows marks the longest part of it that is there (at least half).
// `fits(start, end)` says whether that span is on screen.
export function locate(text, quote, fits = () => true) {
  const parts = quoteParts(quote).map(part => part.slice(0, MAX_QUOTE));
  if (!parts.length) return null;
  if (parts.length > 1) {
    const first = parts[0];
    const last = parts.at(-1);
    for (const [start, end, cost] of places(text, first)) {
      const after = text.slice(end, end + REACH + last.length);
      for (const [, lastEnd, lastCost] of places(after, last)) {
        if (fits(start, end + lastEnd)) return {start, end: end + lastEnd, cost: cost + lastCost};
      }
    }
  }
  const whole = parts.join("").slice(0, MAX_QUOTE);
  for (const [start, end, cost] of places(text, whole)) {
    if (fits(start, end)) return {start, end, cost};
  }
  for (const [start, end, cost] of sharedRuns(text, whole, Math.max(6, Math.ceil(whole.length / 2)))) {
    if (fits(start, end)) return {start, end, cost: whole.length + cost};
  }
  return null;
}

// --- The page ------------------------------------------------------------------------------

// A text node's letters as they are compared, each with the span of `data` it comes from. TeX
// shown as it was typed (a passage keeps $A\cap B$ as text) reads as a formula does.
export function* textLetters(data) {
  for (let at = 0; at < data.length;) {
    bareCommand.lastIndex = at;
    const tex = data[at] === "\\" && bareCommand.exec(data);
    const size = tex ? tex[0].length : data.codePointAt(at) > 0xffff ? 2 : 1;
    const folded = tex ? foldText(commandText(tex[1], true)) : fold(data.slice(at, at + size));
    if (folded) yield [folded, at, at + size];
    at += size;
  }
}

// The text of `root` as it is compared, with where each letter comes from: a place in a text
// node, or a whole formula (an element), read from its TeX.
function lettersOf(root) {
  const letters = [];
  const pieces = [];
  const add = (folded, place) => {
    pieces.push(folded);
    for (let index = 0; index < folded.length; index += 1) letters.push(place);
  };
  const walk = node => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === Node.TEXT_NODE) {
        for (const [folded, start, end] of textLetters(child.data)) add(folded, [child, start, end]);
      } else if (child.nodeType === Node.ELEMENT_NODE && !child.matches(skipped)) {
        const tex = child.classList.contains("katex") && child.querySelector("annotation[encoding='application/x-tex']");
        if (tex) add(foldText(mathText(tex.textContent)), [child]);
        else walk(child);
      }
    }
  };
  walk(root);
  return {text: pieces.join(""), letters};
}

function rangeAt({letters}, start, end) {
  const range = document.createRange();
  const first = letters[start];
  const last = letters[end - 1];
  if (first.length === 1) range.setStartBefore(first[0]);
  else range.setStart(first[0], first[1]);
  if (last.length === 1) range.setEndAfter(last[0]);
  else range.setEnd(last[0], last[2]);
  return range;
}

const shown = range => [...range.getClientRects()].some(box => box.width > 0 && box.height > 0);

const announce = () => window.dispatchEvent(new CustomEvent(POINT_EVENT, {detail: current}));

// A click or tap anywhere but the chat, or Escape, puts the highlighter away. A swipe that only
// scrolls the page makes no click, so the mark stays while the page moves to it.
function dismiss(event) {
  if (event.type === "keydown" && event.key !== "Escape") return;
  if (event.target instanceof Element && event.target.closest(".qb-ai-panel, .qb-ai-launcher")) return;
  clearPoint();
}

function listen(on) {
  const method = on ? "addEventListener" : "removeEventListener";
  document[method]("click", dismiss, true);
  document[method]("keydown", dismiss, true);
}

export function clearPoint() {
  for (const timer of timers) window.clearTimeout(timer);
  timers = [];
  listen(false);
  if (window.CSS?.highlights) {
    CSS.highlights.delete(HIGHLIGHT);
    CSS.highlights.delete(FADING);
  }
  marked?.classList.remove("qb-ai-pointed");
  marked = null;
  if (current !== null) {
    current = null;
    announce();
  }
}

// The quote now marked on the page, if any.
export const pointedQuote = () => current;

function show(range, quote) {
  clearPoint();
  const start = range.startContainer;
  const node = start.nodeType === Node.ELEMENT_NODE ? start.childNodes[range.startOffset] ?? start : start;
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const smooth = document.documentElement.dataset.motion !== "reduce";
  element.scrollIntoView({block: "center", behavior: smooth ? "smooth" : "auto"});
  if (window.CSS?.highlights && typeof Highlight === "function") {
    CSS.highlights.set(HIGHLIGHT, new Highlight(range));
    // A highlight cannot be animated, so it steps to a paler one before it goes.
    timers.push(window.setTimeout(() => {
      CSS.highlights.delete(HIGHLIGHT);
      CSS.highlights.set(FADING, new Highlight(range));
    }, SHOWN_FOR));
  } else {
    // Where a highlight cannot be drawn, the element around the words flashes instead.
    marked = element.closest("p, li, td, div") ?? element;
    marked.classList.add("qb-ai-pointed");
  }
  timers.push(window.setTimeout(clearPoint, SHOWN_FOR + FADES_FOR));
  current = quote;
  announce();
  listen(true);
}

// Points at `quote` in `roots`: the closest match wins, and the first root on a tie (the
// question before the rest of the exam). False when none holds it.
export function pointAt(quote, roots) {
  let best = null;
  for (const root of roots) {
    if (!root) continue;
    const page = lettersOf(root);
    const found = locate(page.text, quote, (start, end) => shown(rangeAt(page, start, end)));
    if (found && (!best || found.cost < best.cost)) best = {...found, page};
    if (best?.cost === 0) break;
  }
  if (!best) return false;
  show(rangeAt(best.page, best.start, best.end), quote);
  return true;
}

// Moves the page to an element (a question) and flashes it.
export function flashElement(element) {
  if (!element) return false;
  clearPoint();
  const smooth = document.documentElement.dataset.motion !== "reduce";
  element.scrollIntoView({block: "start", behavior: smooth ? "smooth" : "auto"});
  marked = element;
  element.classList.add("qb-ai-pointed");
  timers.push(window.setTimeout(clearPoint, 2400));
  return true;
}

// On a phone the chat covers the page, so it steps aside to show what it points at.
export const chatCoversPage = () => window.matchMedia?.("(max-width: 640px)").matches ?? false;
