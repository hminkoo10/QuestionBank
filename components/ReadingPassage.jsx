'use client';

import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Eraser, Highlighter, Minus, MousePointer2, NotebookPen, PenLine, Plus, Redo2, TextSelect, Undo2 } from 'lucide-react';
import PassageInkLayer, { PassageInkDisplay } from './PassageInkLayer.jsx';
import PenColorPicker from './PenColorPicker.jsx';
import FingerInkToggle from './FingerInkToggle.jsx';
import { DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_COLORS, isHighlightColor, readSavedHighlightColor, readSavedPenColor, saveHighlightColor, savePenColor } from './inkColors.js';
import { BASE_READING_SIZE, INK_UNIT, READING_SIZES, createPassageTools, eraseMarksAlong, inkBounds, inkBoxWidth, inkHits, inkPoint, inkStorageKey, inkWidthChanged, readPassageInk, writePassageInk } from './passageInk.js';
import { fingerScrolls, holdStylus, notePen, startOn, stylusErases } from './touchInk.js';
import './reading-passage.css';

// The attempt screen provides one controller so every note surface on it shares the tool, the
// text size and Ctrl+Z.
export const PassageToolsContext = createContext(null);

// Every surface on screen (a shared passage, a question with its choices) shares one CSS highlight
// for each highlighter colour, named qb-exam-reading-<colour> (see reading-passage.css).
const highlightRangesBySurface = new Map();
function paintHighlights() {
  const all = [...highlightRangesBySurface.values()].flat();
  for (const [color] of HIGHLIGHT_COLORS) {
    const ranges = all.filter(item => item.color === color).map(item => item.range);
    if (ranges.length) CSS.highlights.set('qb-exam-reading-' + color, new Highlight(...ranges));
    else CSS.highlights.delete('qb-exam-reading-' + color);
  }
}
const markColor = mark => isHighlightColor(mark.color) ? mark.color : DEFAULT_HIGHLIGHT_COLOR;
const markLimit = 120;
const memoLimit = 6000;
const sizeKey = 'qb:exam-reading-size';
const emptySheet = { marks: [], strokes: [] };
const supportsHighlights = () => Boolean(window.CSS?.highlights && window.Highlight);

export const passageToolOptions = [
  ['select', '선택', MousePointer2, 'V Escape', '선택·스크롤 (V 또는 Esc): 글을 고르고 답을 누르고 화면을 움직입니다'],
  ['pen', '펜', PenLine, 'P', '펜 (P): 짧게 톡 누르면 답이 골라집니다. 터치 화면에서는 두 손가락으로 화면을 움직이고, 펜슬로 쓰면 한 손가락으로도 움직입니다'],
  ['highlight', '형광펜', Highlighter, 'H', '형광펜 (H): 글을 선택한 채 H를 누르면 그 글에 바로 표시합니다'],
  ['erase', '지우개', Eraser, 'E', '지우개 (E): 닿은 획과 글 표시를 통째로 지웁니다'],
];

function useTools() {
  const shared = useContext(PassageToolsContext);
  const fallback = useRef(null);
  return { tools: shared ?? (fallback.current ??= createPassageTools()), shared: Boolean(shared) };
}

// The text size this browser chose last, applied once the screen is shown.
function useSavedReadingSize(tools, active) {
  useEffect(() => {
    if (!active) return;
    try { tools.setSize(Number(localStorage.getItem(sizeKey))); } catch {}
  }, [tools, active]);
}

function ReadingSizeControl({ tools, size, noun }) {
  const index = READING_SIZES.indexOf(size);
  function change(next) {
    if (!tools.setSize(READING_SIZES[next])) return;
    try { localStorage.setItem(sizeKey, String(READING_SIZES[next])); } catch {}
  }
  return <>
    <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label={`${noun} 작게`} disabled={index <= 0} onClick={() => change(index - 1)}><Minus size={15} /></button>
    <span className="qb-reading-fontsize" aria-label={`${noun} 크기 ${size}`}>{size}</span>
    <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label={`${noun} 크게`} disabled={index === READING_SIZES.length - 1} onClick={() => change(index + 1)}><Plus size={15} /></button>
  </>;
}

const elementOf = node => node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
const inkOwner = node => elementOf(node)?.closest('.qb-ink-surface');

// True while the page selection lies inside one note surface.
function selectionInSurface() {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  const surface = inkOwner(range.startContainer);
  return Boolean(surface) && inkOwner(range.endContainer) === surface;
}

function selectedOffsets(root) {
  const selection = window.getSelection();
  if (!root || !selection?.rangeCount || selection.isCollapsed) return null;
  const selected = selection.getRangeAt(0);
  if (inkOwner(selected.startContainer) !== root || inkOwner(selected.endContainer) !== root) return null;
  const prefix = root.ownerDocument.createRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(selected.startContainer, selected.startOffset);
  const start = prefix.toString().length;
  prefix.setEnd(selected.endContainer, selected.endOffset);
  const end = prefix.toString().length;
  return end > start ? { start, end } : null;
}

function highlightRanges(root, offsets) {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let cursor = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node, start: cursor, end: cursor + node.length });
    cursor += node.length;
  }
  return offsets.flatMap(({ start, end }) => {
    const from = nodes.find(item => start >= item.start && start < item.end);
    const to = nodes.find(item => end > item.start && end <= item.end);
    if (!from || !to) return [];
    const range = root.ownerDocument.createRange();
    range.setStart(from.node, start - from.start);
    range.setEnd(to.node, end - to.start);
    return [range];
  });
}

function readSaved(storage, key) {
  try {
    const state = JSON.parse(storage.getItem(key));
    const marks = Array.isArray(state?.marks) ? state.marks.filter(mark =>
      Number.isSafeInteger(mark?.start) && Number.isSafeInteger(mark?.end) && mark.start >= 0 && mark.end > mark.start
    ).slice(0, markLimit).map(({ start, end, color }) => isHighlightColor(color) ? { start, end, color } : { start, end }) : [];
    return { note: typeof state?.note === 'string' ? state.note.slice(0, memoLimit) : '', marks };
  } catch {
    return { note: '', marks: [] };
  }
}

export function readReviewedInk(storage, key) {
  if (!storage || !key) return null;
  const name = 'qb:exam-passage:' + key;
  const { marks } = readSaved(storage, name);
  const strokes = readPassageInk(storage, inkStorageKey(name));
  return marks.length || strokes.length ? { marks, strokes } : null;
}

function useHighlightPaint(content, marks) {
  useEffect(() => {
    const owner = content.current;
    if (!owner || !marks.length || !supportsHighlights()) return;
    highlightRangesBySurface.set(owner, marks.flatMap(mark => highlightRanges(owner, [mark]).map(range => ({ color: markColor(mark), range }))));
    paintHighlights();
    return () => {
      highlightRangesBySurface.delete(owner);
      paintHighlights();
    };
  }, [content, marks]);
}

// The note tools of the attempt screen: one strip at the top of the question that works on every
// surface under it, and stays in reach while the question scrolls. The memo belongs to `memoKey`.
export function NoteToolbar({ memoKey }) {
  const { tools, shared } = useTools();
  useSyncExternalStore(tools.subscribe, tools.version, tools.version);
  useSavedReadingSize(tools, shared);
  const [supportsHighlight, setSupportsHighlight] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const [memo, setMemo] = useState('');
  const [showMemo, setShowMemo] = useState(false);
  const tool = tools.tool();

  useEffect(() => {
    if (!shared) return;
    tools.setPenColor(readSavedPenColor());
    tools.setHighlightColor(readSavedHighlightColor());
  }, [tools, shared]);

  // Picking a colour also picks its tool, ready to write with it.
  function pickPenColor(color) {
    tools.setPenColor(color);
    savePenColor(color);
    tools.setTool('pen');
  }

  // The highlighter's colour is also the colour of 선택한 글 표시.
  function pickHighlightColor(color) {
    tools.setHighlightColor(color);
    saveHighlightColor(color);
    tools.setTool('highlight');
  }

  useEffect(() => {
    const supported = supportsHighlights();
    setSupportsHighlight(supported);
    if (!supported) return;
    const track = () => setHasSelection(selectionInSurface());
    document.addEventListener('selectionchange', track);
    return () => document.removeEventListener('selectionchange', track);
  }, []);

  // A memo written earlier opens with its question.
  useEffect(() => {
    let saved = '';
    try { saved = (localStorage.getItem(memoKey) ?? '').slice(0, memoLimit); } catch {}
    setMemo(saved);
    setShowMemo(Boolean(saved));
  }, [memoKey]);

  function updateMemo(value) {
    setMemo(value);
    try {
      if (value) localStorage.setItem(memoKey, value);
      else localStorage.removeItem(memoKey);
    } catch {}
  }

  return <>
    <div className="qb-reading-toolbar qb-note-toolbar">
      <div className="qb-reading-marks">
        <div className="qb-exam-inline-actions" role="group" aria-label="필기 도구">
          {passageToolOptions.map(([value, label, Icon, keys, hint]) => <Fragment key={value}>
            <button
              type="button" className="qb-exam-button qb-exam-note-tool qb-reading-tool" aria-pressed={tool === value}
              aria-keyshortcuts={keys} title={hint} onClick={() => tools.setTool(value)}
            ><Icon size={15} aria-hidden="true" /><span>{label}</span></button>
            {value === 'pen' && <PenColorPicker color={tools.penColor()} onPick={pickPenColor} />}
            {value === 'highlight' && <PenColorPicker kind="highlight" colors={HIGHLIGHT_COLORS} label="형광펜 색" color={tools.highlightColor()} onPick={pickHighlightColor} />}
          </Fragment>)}
        </div>
        <div className="qb-exam-inline-actions">
          <FingerInkToggle />
          {supportsHighlight && <button type="button" className="qb-exam-button qb-reading-mark" disabled={!hasSelection}
            aria-keyshortcuts="H" title="선택한 글 표시 (H): 형광펜 색으로 표시하고, 지우개로 지웁니다" onPointerDown={event => event.preventDefault()} onClick={() => tools.markSelection(true)}><TextSelect size={15} aria-hidden="true" /><span>선택한 글 표시</span></button>}
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="되돌리기" title="되돌리기 (Ctrl/⌘+Z)"
            aria-keyshortcuts="Control+Z Meta+Z" disabled={!tools.canUndo()} onClick={() => tools.undo()}><Undo2 size={15} /></button>
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="다시 실행" title="다시 실행 (Ctrl/⌘+Shift+Z, Ctrl+Y)"
            aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" disabled={!tools.canRedo()} onClick={() => tools.redo()}><Redo2 size={15} /></button>
        </div>
      </div>
      <div className="qb-exam-inline-actions qb-reading-view" role="group" aria-label="글자 크기와 메모">
        <ReadingSizeControl tools={tools} size={tools.size()} noun="글자" />
        <button type="button" className="qb-exam-button qb-reading-memo" aria-expanded={showMemo} aria-controls="qb-note-memo"
          onClick={() => setShowMemo(value => !value)}><NotebookPen size={15} aria-hidden="true" /><span>메모</span></button>
      </div>
    </div>
    {showMemo && <label className="qb-exam-field qb-note-memo" id="qb-note-memo">내 메모
      <textarea rows={3} maxLength={memoLimit} value={memo} onChange={event => updateMemo(event.target.value)} placeholder="이 문항에 대한 생각을 적어 두세요." />
      <small>임시저장하면 계정에도 저장돼 다른 기기에서 이어서 볼 수 있어요.</small>
    </label>}
  </>;
}

// The furthest point of any stroke on the chosen axis, in ink units.
function inkExtent(strokes, axis) {
  let extent = 0;
  for (const stroke of strokes) {
    for (let index = axis; index < stroke.points.length; index += 2) extent = Math.max(extent, stroke.points[index]);
  }
  return extent;
}

// How far left of the text box any stroke reaches (written in the paper's left margin), in ink units.
function inkReachLeft(strokes) {
  let reach = 0;
  for (const stroke of strokes) {
    for (let index = 0; index < stroke.points.length; index += 2) reach = Math.max(reach, -stroke.points[index]);
  }
  return reach;
}

// How far a question's ink layer reaches into the blank paper beside it on the attempt screen:
// to both edges of the paper, less a little room by its border. Beside a passage (the wide
// two-column layout) only the narrow gutter on the right is blank, which the stylesheet sets.
const paperEdge = 10;
function usePaperMargins(content, enabled) {
  useLayoutEffect(() => {
    const node = content.current;
    const paper = enabled ? node?.closest('.qb-exam-attempt-paper') : null;
    if (!paper) return;
    const wide = window.matchMedia('(min-width: 900px)');
    let frame = 0;
    const measure = () => {
      window.cancelAnimationFrame(frame);
      frame = 0;
      if (node.closest('.qb-exam-split') && wide.matches) {
        node.style.setProperty('--qb-ink-start', '0px');
        node.style.removeProperty('--qb-ink-margin-end');
        return;
      }
      const box = node.getBoundingClientRect();
      const sheet = paper.getBoundingClientRect();
      node.style.setProperty('--qb-ink-start', Math.max(0, Math.floor(box.left - sheet.left - paperEdge)) + 'px');
      node.style.setProperty('--qb-ink-margin-end', Math.max(0, Math.floor(sheet.right - paperEdge - box.right)) + 'px');
    };
    // Measured again once a question slides into place, since the slide moves it on the page.
    const later = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(later);
    resize.observe(node);
    resize.observe(paper);
    measure();
    wide.addEventListener('change', later);
    paper.addEventListener('animationend', later);
    paper.addEventListener('transitionend', later);
    return () => {
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      wide.removeEventListener('change', later);
      paper.removeEventListener('animationend', later);
      paper.removeEventListener('transitionend', later);
      node.style.removeProperty('--qb-ink-start');
      node.style.removeProperty('--qb-ink-margin-end');
    };
  }, [content, enabled]);
}

// Where the content above the working space ends, in px from the surface's top.
function contentBottom(surface) {
  let bottom = 0;
  for (const child of surface.children) {
    if (!child.matches('.qb-reading-ink, .qb-exam-scratch')) bottom = Math.max(bottom, child.offsetTop + child.offsetHeight);
  }
  return bottom;
}

const scratchSize = { open: 240, room: 160, max: 4000 };

export function ReviewInkSurface({ ink, className, scratch = false, children }) {
  const content = useRef(null);
  const [bottom, setBottom] = useState(0);
  const size = BASE_READING_SIZE;
  useHighlightPaint(content, ink.marks);
  useLayoutEffect(() => {
    const node = content.current;
    if (!scratch || !node || !ink.strokes.length) return;
    const measure = () => setBottom(contentBottom(node));
    const resize = new ResizeObserver(measure);
    measure();
    for (const child of node.children) {
      if (!child.matches('.qb-reading-ink, .qb-exam-scratch')) resize.observe(child);
    }
    return () => resize.disconnect();
  }, [scratch, ink.strokes]);
  const written = inkExtent(ink.strokes, 1) * size / INK_UNIT - bottom;
  const scratchHeight = scratch && written > 4 ? Math.min(scratchSize.max, Math.ceil(written + 24)) : 0;
  const width = ink.strokes.at(-1)?.w;
  const right = inkExtent(ink.strokes, 0);
  const displayWidth = width && right > width ? (right / INK_UNIT + 1) * size : undefined;
  // Working written in the paper's left margin gets room of its own left of the question.
  const reach = inkReachLeft(ink.strokes);
  const start = reach > 0 ? Math.ceil((reach / INK_UNIT + 0.5) * size) : 0;
  const boxWidth = width ? width * size / INK_UNIT : 0;
  // What is written, margins on both sides included, sits in the middle of the space it has;
  // where it is wider, the question opens in the middle and the margins scroll into view.
  const writtenWidth = start + Math.max(boxWidth, displayWidth ?? 0);
  const centred = useCentredScroll(width ? start + boxWidth / 2 : null);
  const surface = <div ref={content} className={`qb-ink-surface qb-review-ink-surface ${className}`}
    style={width ? { width: boxWidth, maxWidth: 'none', marginInlineStart: `max(${start}px, calc((100% - ${writtenWidth}px) / 2 + ${start}px))` } : undefined}>
    {children}
    {scratchHeight > 0 && <div className="qb-exam-scratch" style={{ height: scratchHeight }}><span>풀이 공간</span></div>}
    {ink.strokes.length > 0 && <PassageInkDisplay strokes={ink.strokes} size={size} displayWidth={displayWidth} start={start} />}
  </div>;
  return width ? <div ref={centred} className="qb-review-ink-scroll">{surface}</div> : surface;
}

// Scrolls a sideways scroller, once, so the point `middle` px from its start is in the middle of
// what it shows: a question written with wide margins opens on the question, not its left margin.
function useCentredScroll(middle) {
  const scroller = useRef(null);
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node || middle == null || node.scrollWidth <= node.clientWidth) return;
    node.scrollLeft = Math.max(0, Math.min(node.scrollWidth - node.clientWidth, middle - node.clientWidth / 2));
  }, [middle]);
  return scroller;
}

// A box that takes pen and highlighter strokes and text marks, saved in this browser under
// `storageKey`. Its contents scale with the shared text size, so strokes (stored in units of
// that size) stay on their words; `label` names it in notices.
// With the select tool on, a stylus acts like a finger: it never switches to the pen by itself.
// With `scratch` (a question) blank 풀이 공간 opens under the content while a drawing tool is on,
// and grows as the working nears its end; it stays as long as anything is written in it.
export function InkSurface({ storageKey, className, label = '지문', scratch = false, children }) {
  const { tools } = useTools();
  useSyncExternalStore(tools.subscribe, tools.version, tools.version);
  const content = useRef(null);
  usePaperMargins(content, scratch);
  const rememberedSelection = useRef(null);
  const sheetRef = useRef(emptySheet);
  const noteRef = useRef('');
  const [sheet, setSheet] = useState(emptySheet);
  // The marks left while the eraser is still moving, before the change is kept.
  const [erasingMarks, setErasingMarks] = useState(null);
  const [supportsHighlight, setSupportsHighlight] = useState(false);
  const [inkStored, setInkStored] = useState(true);
  const [inkFull, setInkFull] = useState(false);
  const [boxPixels, setBoxPixels] = useState(0);
  const [bottom, setBottom] = useState(0);
  const storage = 'qb:exam-passage:' + storageKey;
  const inkKey = inkStorageKey(storage);
  const tool = tools.tool();
  const size = tools.size();

  // Marks keep the note an older version saved with them.
  function saveMarks(marks) {
    try { localStorage.setItem(storage, JSON.stringify({ note: noteRef.current, marks })); } catch {}
  }

  // Shows a sheet (after a new mark or stroke, an undo or a redo) and saves the part that changed.
  function show(next) {
    const previous = sheetRef.current;
    sheetRef.current = next;
    setSheet(next);
    if (next.marks !== previous.marks) saveMarks(next.marks);
    if (next.strokes !== previous.strokes) {
      let stored;
      try { stored = writePassageInk(window.localStorage, inkKey, next.strokes); } catch { stored = false; }
      setInkStored(stored);
      if (next.strokes.length < previous.strokes.length) setInkFull(false);
    }
  }

  function commit(next, group) {
    tools.record(storage, sheetRef.current, next, group);
    show(next);
  }

  function markSelection(useRemembered) {
    if (!supportsHighlights()) return false;
    const offsets = selectedOffsets(content.current) || (useRemembered ? rememberedSelection.current : null);
    const current = sheetRef.current;
    if (!offsets || current.marks.length >= markLimit) return false;
    const color = tools.highlightColor();
    const mark = color === DEFAULT_HIGHLIGHT_COLOR ? offsets : { ...offsets, color };
    commit({ ...current, marks: [...current.marks, mark] });
    window.getSelection()?.removeAllRanges();
    rememberedSelection.current = null;
    return true;
  }

  useEffect(() => {
    const saved = readSaved(window.localStorage, storage);
    noteRef.current = saved.note;
    let strokes = [];
    try { strokes = readPassageInk(window.localStorage, inkKey); } catch {}
    const initial = tools.sheet(storage) ?? { marks: saved.marks, strokes };
    sheetRef.current = initial;
    setSheet(initial);
    setSupportsHighlight(supportsHighlights());
    // show and markSelection read only refs and this render's storage keys, so the handle stays valid.
    return tools.mount(storage, { apply: show, markSelection }, initial);
  }, [storage, inkKey, tools]);

  useEffect(() => {
    if (!supportsHighlight) return;
    const track = () => { rememberedSelection.current = selectedOffsets(content.current); };
    document.addEventListener('selectionchange', track);
    return () => document.removeEventListener('selectionchange', track);
  }, [supportsHighlight]);

  const shownMarks = erasingMarks ?? sheet.marks;
  useHighlightPaint(content, shownMarks);

  // Where each mark's text lies inside the ink layer's box `bounds`, in ink units.
  function markBoxes(bounds) {
    const owner = content.current;
    if (!owner || !supportsHighlight) return [];
    const scale = INK_UNIT / size;
    return sheetRef.current.marks.map(mark => highlightRanges(owner, [mark]).flatMap(range => [...range.getClientRects()])
      .map(rect => [(rect.left - bounds.left) * scale, (rect.top - bounds.top) * scale, (rect.right - bounds.left) * scale, (rect.bottom - bounds.top) * scale]));
  }

  // The box's width, to warn when strokes were drawn at another width; and where its content ends.
  useEffect(() => {
    const node = content.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setBoxPixels(entry.contentRect.width);
      setBottom(contentBottom(node));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (scratch && content.current) setBottom(contentBottom(content.current));
  });

  // With a drawing tool on, a stylus dragging over the text writes instead of scrolling or selecting
  // it. With the select tool on, a stylus scrolls, selects and presses like a finger.
  useEffect(() => {
    const node = content.current;
    if (!node) return;
    const hold = event => {
      if (tools.tool() !== 'select') holdStylus(event);
    };
    node.addEventListener('touchstart', hold, { passive: false });
    return () => node.removeEventListener('touchstart', hold);
  }, [tools]);

  // Ink saved before an inline passage had its own layer still belongs to the question.
  // Starting the eraser directly on one of those marks lets the question layer remove it.
  function eraseQuestionInk(event) {
    const currentTool = tools.tool();
    const barrelEraser = stylusErases(event);
    if ((currentTool !== 'erase' && (!barrelEraser || currentTool === 'select')) ||
      !event.isPrimary || (event.button !== 0 && !barrelEraser) || fingerScrolls(event)) return;
    const { marks, strokes } = sheetRef.current;
    if (!marks.length && !strokes.length) return;
    const layer = content.current?.querySelector(':scope > .qb-reading-ink');
    if (!layer) return;
    const bounds = inkBounds(layer);
    const point = inkPoint(event, bounds, size);
    if (!strokes.some(stroke => inkHits(stroke, point)) &&
      (!marks.length || eraseMarksAlong(marks, markBoxes(bounds), point, point) === marks)) return;
    event.preventDefault();
    event.stopPropagation();
    startOn(layer, event.nativeEvent);
  }

  function surfaceDown(event) {
    if (inkOwner(event.target) !== content.current) {
      eraseQuestionInk(event);
      return;
    }
    notePen(event);
  }

  const lowest = useMemo(() => inkExtent(sheet.strokes, 1), [sheet.strokes]);
  const written = lowest * size / INK_UNIT - bottom;
  const scratchHeight = !scratch ? 0 : Math.min(scratchSize.max, Math.round(Math.max(
    tool !== 'select' ? scratchSize.open : 0,
    written > 4 ? written + (tool !== 'select' ? scratchSize.room : 24) : 0,
  )));

  const offWidth = boxPixels > 0 && inkWidthChanged(sheet.strokes, inkBoxWidth(boxPixels, size));
  const notice = !inkStored ? '브라우저 저장 공간에 필기를 기록하지 못했습니다.' :
    inkFull ? `이 ${label}에는 필기를 더 저장할 수 없습니다. 지우개로 일부를 지운 뒤 써 주세요.` :
    offWidth ? '화면 폭이나 글자 크기가 필기할 때와 달라 일부 필기가 글자와 어긋날 수 있습니다.' : '';
  return <>
    {notice && <p className="qb-reading-notice" role="status">{notice}</p>}
    <div ref={content} className={'qb-ink-surface' + (className ? ' ' + className : '')} data-drawing={tool !== 'select' || undefined} onPointerDownCapture={surfaceDown}>
      {children}
      {scratchHeight > 0 && <div className="qb-exam-scratch" style={{ height: scratchHeight }} aria-hidden="true"><span>풀이 공간</span></div>}
      <PassageInkLayer strokes={sheet.strokes} marks={sheet.marks} markBoxes={markBoxes} size={size} tool={tool}
        color={tools.penColor()} highlightColor={tools.highlightColor()}
        onChange={(strokes, group) => commit({ ...sheetRef.current, strokes }, group)}
        onErase={(strokes, marks, group) => {
          setErasingMarks(null);
          commit({ ...sheetRef.current, strokes, marks }, group);
        }}
        onMarks={setErasingMarks} onFull={() => setInkFull(true)} />
    </div>
  </>;
}

// `instruction` is the line over a shared passage ("[1~3] 다음 글을 읽고 물음에 답하시오.");
// `showTitle` prints the title centred over the text, as a titled passage on a paper.
// With `storageKey` (the attempt screen) the text takes notes; the tools sit in the NoteToolbar
// at the top of the question. Elsewhere (results, editor preview) only a text-size control shows,
// unless `toolbar` is off.
export default function ReadingPassage({ title, showTitle = false, instruction, className, storageKey, reviewedInk, fixedSize = Boolean(reviewedInk), toolbar = true, children }) {
  const { tools, shared } = useTools();
  const chosenSize = useSyncExternalStore(tools.subscribe, tools.size, tools.size);
  const size = fixedSize ? BASE_READING_SIZE : chosenSize;
  useSavedReadingSize(tools, !shared && !fixedSize);
  // The reading size is set on the whole passage so its title scales with the text.
  return (
    <aside className={'qb-exam-passage qb-reading-passage' + (className ? ' ' + className : '')} aria-label={title} style={{ '--qb-reading-size': size + 'px' }}>
      {instruction && <p className="qb-reading-instruction">{instruction}</p>}
      {!showTitle && <h4 className="qb-visually-hidden">{title}</h4>}
      {toolbar && !storageKey && !fixedSize && <div className="qb-reading-toolbar">
        <div className="qb-exam-inline-actions qb-reading-view" role="group" aria-label="지문 읽기 도구">
          <ReadingSizeControl tools={tools} size={size} noun="지문 글자" />
        </div>
      </div>}
      {showTitle && <h4 className="qb-reading-title">{title}</h4>}
      {reviewedInk ? <ReviewInkSurface ink={reviewedInk} className="qb-reading-content">{children}</ReviewInkSurface> : storageKey
        ? <InkSurface storageKey={storageKey} className="qb-reading-content">{children}</InkSurface>
        : <div className="qb-reading-content">{children}</div>}
    </aside>
  );
}
