// [[보기:인용]] from the AI helper: finds the quoted words on the page and marks them with a
// highlighter, the way a teacher points at a line of the passage. Spacing, quotation marks and
// case are ignored, since the AI copies the text as it reads it rather than as it is laid out.
// The chat itself, math read-outs and hidden text are never searched.
// The mark does not stay: it fades after a few seconds, and goes at once with a click or tap on
// the page, Escape, or a second press of the same button.

const HIGHLIGHT = "qb-ai-point";
const FADING = "qb-ai-point-fading";
const SHOWN_FOR = 8000;
const FADES_FOR = 1200;
export const POINT_EVENT = "qb-ai-point-change";
const ignored = /[\s"'“”‘’「」『』〈〉《》·…]/u;
const skipped = ".qb-ai-panel, .qb-ai-launcher, script, style, noscript, .katex-mathml, [aria-hidden='true'], [hidden]";
let timers = [];
let marked = null;
let current = null;

const squeeze = text => [...String(text ?? "")].filter(letter => !ignored.test(letter)).join("").toLocaleLowerCase();

// The visible text of `root`, letter by letter, with where each letter is.
function lettersOf(root) {
  const letters = [];
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest(skipped) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = node.data;
    for (let at = 0; at < data.length; at += 1) {
      if (ignored.test(data[at])) continue;
      text += data[at].toLocaleLowerCase();
      letters.push([node, at]);
    }
  }
  return {text, letters};
}

function rangeAt({letters}, start, length) {
  const range = document.createRange();
  const [first, firstAt] = letters[start];
  const [last, lastAt] = letters[start + length - 1];
  range.setStart(first, firstAt);
  range.setEnd(last, lastAt + 1);
  return range;
}

const shown = range => [...range.getClientRects()].some(box => box.width > 0 && box.height > 0);

// The first shown place in `root` that holds the quote, or failing that its longest start
// (at least 6 letters), since a quote can run on past what the page shows.
function find(root, quote) {
  const page = lettersOf(root);
  for (let length = quote.length; length >= Math.min(6, quote.length); length -= length > 12 ? 4 : 1) {
    const part = quote.slice(0, length);
    for (let at = page.text.indexOf(part); at >= 0; at = page.text.indexOf(part, at + 1)) {
      const range = rangeAt(page, at, length);
      if (shown(range)) return range;
    }
  }
  return null;
}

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
  const element = range.startContainer.parentElement;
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

// Points at `quote` in the first of `roots` that holds it; false when none does.
export function pointAt(quote, roots) {
  const wanted = squeeze(quote);
  if (wanted.length < 2) return false;
  for (const root of roots) {
    if (!root) continue;
    const range = find(root, wanted);
    if (range) {
      show(range, quote);
      return true;
    }
  }
  return false;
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
