// Sets justified Korean exam text line by line, as a printed paper is set. Left to the browser, a
// justified line whose next word just went down spreads the room that leaves between every letter
// ("기 생 들 은 흰 손"). Here each line that another line of its paragraph follows is set one of
// three ways, whichever disturbs it least:
// - pull: the word that went down comes up, the line's letters set a little closer;
// - open: the word stays down and the line's spaces open, its letters only a touch;
// - split: when pulling would crush the letters and opening would leave holes, the next word is
//   broken at the line's end, as a paper does when it must.
// Only styles change (letter and word spacing, where a word may break): the text and its nodes stay
// as React made them, so saved highlight offsets and selections read the same text.

// Words and spaces are spans of their own (see textRun in examPresentation.jsx); formulas, inline
// boxes and the like are set as single items.
const WORDS = ".qb-w, .qb-exam-han";
const ATOMS = ".katex, .qb-exam-subscript, code, .qb-exam-inline-box, .qb-exam-points, img";
const SPACES = ".qb-s";
const SKIPPED = "pre, .katex-display, .qb-exam-graph, .qb-exam-box-label";
// What ends a line wherever it falls: a block between two words of the same container.
const BREAKS = "pre, .katex-display, .qb-exam-graph, .qb-exam-box, .qb-exam-region, .qb-exam-align";
// The blocks a line is set in: a paragraph, an aligned line, a box, an [A] region, or the text itself.
const CONTAINERS = ".qb-exam-para, .qb-exam-align, .qb-exam-box > div, .qb-exam-region-body, .qb-exam-text";

// In em. Pulling sets each letter at most `pullMax` closer, and is taken at once while it needs no
// more than `pullEasy`; opening widens each space by at most `openMax` (a line that needs no more
// than `openEasy` is simply opened), and gives the letters at most `fill` each of what the spaces
// cannot take. A line that can be set neither way is split.
export const FIT = {pullEasy: 0.03, pullMax: 0.08, openEasy: 0.5, openMax: 1, fill: 0.04};

// Room left at a line's end, in px, so that rounding never sends its last word down.
const MARGIN = 0.5;
const touchedBy = new WeakMap();

// Puts a block back as the browser sets it.
export function unfitLines(block) {
  for (const element of touchedBy.get(block) ?? []) {
    element.style.letterSpacing = "";
    element.style.wordSpacing = "";
    element.style.wordBreak = "";
    element.style.textAlign = "";
    element.style.textWrap = "";
  }
  touchedBy.delete(block);
}

// Whether the browser would justify the block: the exam screens justify the question, its passage
// and its choices; English is left to the browser, and so is a phone's ragged text.
export function justifies(block) {
  return !block.classList.contains("qb-exam-latin") && getComputedStyle(block).textAlign === "justify";
}

export function fitLines(block, fit = FIT) {
  unfitLines(block);
  if (!block.isConnected || !block.clientWidth || !justifies(block)) return;

  const blockStyle = getComputedStyle(block);
  const em = parseFloat(blockStyle.fontSize);
  const baseLetters = parseFloat(blockStyle.letterSpacing) || 0;
  const baseWords = parseFloat(blockStyle.wordSpacing) || 0;

  // The containers the browser justifies; text with Chinese characters is set flush left by CSS.
  const justified = new Map();
  const containerOf = (element) => element.parentElement.closest(CONTAINERS);
  const isJustified = (container) => {
    if (!justified.has(container)) justified.set(container, getComputedStyle(container).textAlign === "justify");
    return justified.get(container);
  };
  const owned = (element) => {
    if (element.closest(".qb-exam-text") !== block || element.closest(SKIPPED)) return false;
    const atom = element.parentElement.closest(ATOMS);
    return !(atom && block.contains(atom));
  };
  const tokens = [...block.querySelectorAll(`${WORDS}, ${ATOMS}, ${SPACES}`)]
    .filter((token) => owned(token) && isJustified(containerOf(token)));
  const items = tokens.filter((token) => !token.matches(SPACES));
  if (items.length < 2) return;
  // A single line (most choices) is never spread.
  const first = items[0].getClientRects()[0];
  const last = [...items.at(-1).getClientRects()].at(-1);
  if (first && last && last.top < first.bottom && last.bottom > first.top) return;

  const touched = new Set();
  touchedBy.set(block, touched);
  const style = (element) => {
    touched.add(element);
    return element.style;
  };

  // Lines set by the browser's own rules break where they like; ours are set flush left and spread here.
  for (const [container, justify] of justified) {
    if (!justify) continue;
    style(container).textAlign = "left";
    style(container).textWrap = "wrap";
  }

  const containerAt = items.map(containerOf);
  const position = new Map(tokens.map((token, index) => [token, index]));
  const breakers = [...block.querySelectorAll(BREAKS)];
  const blockBetween = (before, after) => breakers.some((breaker) =>
    before.compareDocumentPosition(breaker) & Node.DOCUMENT_POSITION_FOLLOWING &&
    breaker.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING && !breaker.contains(after));
  // Before each item: the spaces between it and the item before, and whether a line must end there
  // (another container, a line break typed in the text, or a block).
  const spacesBefore = items.map((item, index) => index ? tokens.slice(position.get(items[index - 1]) + 1, position.get(item)) : []);
  const forcedBefore = items.map((item, index) => {
    if (!index) return true;
    const before = items[index - 1];
    if (containerAt[index] !== containerAt[index - 1]) return true;
    const range = document.createRange();
    range.setStartAfter(before);
    range.setEndBefore(item);
    return range.toString().includes("\n") || blockBetween(before, item);
  });
  const anyBetween = (list, from, to) => {
    for (let index = from + 1; index <= to; index++) if (list[index] === true || list[index].length) return true;
    return false;
  };

  const isWord = (item) => item.matches(WORDS);
  const letters = (words) => words.reduce((count, word) => count + [...word.textContent].length, 0);
  const spaceChars = (gaps) => gaps.reduce((count, gap) => count + gap.textContent.length, 0);

  // A space as wide as the face sets it, now that no line is justified.
  const spaceWidths = tokens.filter((token) => token.matches(SPACES) && token.textContent.length === 1)
    .flatMap((token) => [...token.getClientRects()].map((rect) => rect.width)).filter((width) => width > 0);
  const space = spaceWidths.length ? Math.min(...spaceWidths) : em / 4;

  const edges = new Map();
  const edgeOf = (container) => {
    if (!edges.has(container)) {
      const box = container.getBoundingClientRect();
      const boxStyle = getComputedStyle(container);
      edges.set(container, box.right - parseFloat(boxStyle.paddingRight) - parseFloat(boxStyle.borderRightWidth));
    }
    return edges.get(container);
  };

  // Where an item lies, one box per line it is on (an element with parts of its own, as "[3점]" or
  // a formula, reports a box for each part).
  function boxes(item) {
    const lines = [];
    for (const rect of item.getClientRects()) {
      if (!rect.width && !rect.height) continue;
      const last = lines.at(-1);
      if (last && rect.left >= last.right - 1 && rect.top < last.bottom) {
        last.right = Math.max(last.right, rect.right);
        last.bottom = Math.max(last.bottom, rect.bottom);
      } else lines.push({left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom});
    }
    return lines;
  }

  // The lines as laid out now, from piece `from` on and at most `count` of them: each a list of
  // pieces (an item, or the part of one broken over lines on that line), and whether a line of the
  // same paragraph follows it.
  function layout(from, count = Infinity) {
    const lines = [];
    let line = null;
    let last = null;
    for (let index = from.index; index < items.length; index++) {
      const rects = boxes(items[index]);
      for (let part = index === from.index ? from.part : 0; part < rects.length; part++) {
        const rect = rects[part];
        const forced = Boolean(last) && last.index !== index && anyBetween(forcedBefore, last.index, index);
        if (!line || part > 0 || forced || rect.left < last.rect.right - 0.5) {
          if (line) {
            line.follows = !forced;
            if (lines.length === count) return lines;
          }
          line = {pieces: [], follows: false, from: {index, part}, container: containerAt[index]};
          lines.push(line);
        }
        last = {item: items[index], index, part, rect, whole: rects.length === 1};
        line.pieces.push(last);
      }
    }
    return lines;
  }
  const lineAt = (from) => layout(from, 1)[0];
  const gapsOf = (line) => {
    const gaps = [];
    for (let index = line.pieces[0].index + 1; index <= line.pieces.at(-1).index; index++) gaps.push(...spacesBefore[index]);
    return gaps;
  };
  const wholeWords = (line) => line.pieces.filter((piece) => piece.whole && isWord(piece.item)).map((piece) => piece.item);
  const shift = (words, delta) => {
    for (const word of words) style(word).letterSpacing = (word.style.letterSpacing ? parseFloat(word.style.letterSpacing) : baseLetters) + delta + "px";
  };

  // How a line would be set: its next word (with what is written against it, as "f(x)의") pulled
  // up, or left down and the line spread.
  function measure(line, next) {
    const end = line.pieces.at(-1);
    const edge = edgeOf(line.container);
    const slack = edge - end.rect.right;
    const spaces = spaceChars(gapsOf(line));
    const own = letters(wholeWords(line));
    const open = spaces ? slack / spaces / em : slack > MARGIN ? Infinity : 0;
    const fits = slack <= (spaces * fit.openMax + own * fit.fill) * em + MARGIN;

    const unit = [next.pieces[0]];
    for (const piece of next.pieces.slice(1)) {
      if (anyBetween(spacesBefore, unit.at(-1).index, piece.index)) break;
      unit.push(piece);
    }
    const words = [...wholeWords(line), ...unit.filter((piece) => isWord(piece.item)).map((piece) => piece.item)];
    const count = letters(words);
    const gap = anyBetween(spacesBefore, end.index, unit[0].index) ? spaceChars(spacesBefore[unit[0].index]) * space : 0;
    const overflow = Math.max(0, end.rect.right + gap + unit.at(-1).rect.right - unit[0].rect.left - edge + MARGIN);
    const pullable = next.pieces[0].part === 0 && unit.every((piece) => piece.whole) && count > 0;
    const pull = pullable ? overflow / count / em : Infinity;
    return {open, fits, pull, unit, words, overflow, count};
  }

  function pull(line, plan) {
    const delta = plan.overflow / plan.count;
    shift(plan.words, -delta);
    const last = plan.unit.at(-1).item;
    if (lineAt(line.from).pieces.some((piece) => piece.item === last && piece.whole)) return true;
    shift(plan.words, delta);
    return false;
  }

  // The next word breaks where the line ends: as many of its letters as fit stay on the line.
  function split(line, plan) {
    const word = plan.unit.find((piece) => piece.item.matches(".qb-w"))?.item;
    if (!word || [...word.textContent].length < 2) return false;
    style(word).wordBreak = "break-all";
    if (lineAt(line.from).pieces.some((piece) => piece.item === word)) return true;
    word.style.wordBreak = "";
    return false;
  }

  // Spreads a line to its edge: its spaces open first, as in a paper set in Hangul, and what they
  // cannot take goes, a little, between its letters.
  function spread(line) {
    const end = line.pieces.at(-1);
    const slack = edgeOf(line.container) - end.rect.right - MARGIN;
    if (slack <= 0) return null;
    const gaps = gapsOf(line);
    const spaces = spaceChars(gaps);
    const words = wholeWords(line);
    const own = letters(words);
    const opened = spaces ? Math.min(slack / spaces, fit.openMax * em) : 0;
    const rest = slack - opened * spaces;
    const added = own && rest > 0.1 ? Math.min(rest / own, fit.fill * em) : 0;
    if (!opened && !added) return null;
    for (const gap of gaps) style(gap).wordSpacing = baseWords + opened + "px";
    if (added) shift(words, added);
    return {line, end, gaps, words, added};
  }
  const undoSpread = ({gaps, words, added}) => {
    for (const gap of gaps) gap.style.wordSpacing = "";
    if (added) shift(words, -added);
  };

  const spreads = [];
  let from = {index: 0, part: 0};
  for (;;) {
    let [line, next] = layout(from, 2);
    if (!next) break;
    if (line.follows) {
      const plan = measure(line, next);
      let changed = false;
      if (plan.pull <= fit.pullEasy) changed = pull(line, plan);
      else if (plan.open > fit.openEasy) {
        if (plan.pull <= fit.pullMax && (!plan.fits || plan.pull / fit.pullMax <= plan.open / fit.openMax)) changed = pull(line, plan);
        if (!changed && !plan.fits) changed = split(line, plan);
      }
      if (changed) [line, next] = layout(from, 2);
      // Spreading a line moves no word to another line: every line is spread at the end, together.
      if (line.follows) spreads.push(line);
    }
    if (!next) break;
    from = next.from;
  }

  // Opening a line never moves a word, but rounding might: a line whose last word went down is
  // set back as it was, and the lines after it are checked again.
  let pending = spreads.map(spread).filter(Boolean);
  for (let round = 0; pending.length && round < 4; round++) {
    const moved = pending.filter(({line, end}) => {
      const now = lineAt(line.from).pieces.at(-1);
      return now.item !== end.item || now.part !== end.part || now.rect.right > edgeOf(line.container) + MARGIN;
    });
    moved.forEach(undoSpread);
    pending = moved.length ? pending.filter((entry) => !moved.includes(entry)) : [];
  }
}
