'use client';

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Eraser, Highlighter, Minus, MousePointer2, NotebookPen, PenLine, Plus, Redo2, TextSelect, Undo2 } from 'lucide-react';
import PassageInkLayer from './PassageInkLayer.jsx';
import { createPassageTools, inkBoxWidth, inkStorageKey, inkWidthChanged, readPassageInk, writePassageInk } from './passageInk.js';
import './reading-passage.css';

// The attempt screen provides one controller so every passage on it shares the tool and Ctrl+Z.
export const PassageToolsContext = createContext(null);

const highlightName = 'qb-exam-reading';
// Every passage on screen (a shared one and a question's own) shares one CSS highlight.
const highlightRangesByPassage = new Map();
function paintHighlights() {
  if (highlightRangesByPassage.size) CSS.highlights.set(highlightName, new Highlight(...[...highlightRangesByPassage.values()].flat()));
  else CSS.highlights.delete(highlightName);
}
const textSizes = [16, 18, 20, 22];
const markLimit = 120;
const emptySheet = { marks: [], strokes: [] };
const supportsHighlights = () => Boolean(window.CSS?.highlights && window.Highlight);

export const passageToolOptions = [
  ['select', '선택', MousePointer2, 'V Escape', '선택·스크롤 (V 또는 Esc): 글을 고르고 화면을 움직입니다'],
  ['pen', '펜', PenLine, 'P', '펜 (P)'],
  ['highlight', '형광펜', Highlighter, 'H', '형광펜 (H): 글을 선택한 채 H를 누르면 그 글에 바로 표시합니다'],
  ['erase', '지우개', Eraser, 'E', '지우개 (E): 닿은 획을 통째로 지웁니다'],
];

function selectedOffsets(root) {
  const selection = window.getSelection();
  if (!root || !selection?.rangeCount || selection.isCollapsed) return null;
  const selected = selection.getRangeAt(0);
  if (!root.contains(selected.startContainer) || !root.contains(selected.endContainer)) return null;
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

function readSaved(key) {
  try {
    const state = JSON.parse(localStorage.getItem(key));
    const marks = Array.isArray(state?.marks) ? state.marks.filter(mark =>
      Number.isSafeInteger(mark?.start) && Number.isSafeInteger(mark?.end) && mark.start >= 0 && mark.end > mark.start
    ).slice(0, markLimit) : [];
    return { note: typeof state?.note === 'string' ? state.note.slice(0, 6000) : '', marks };
  } catch {
    return { note: '', marks: [] };
  }
}

// `instruction` is the line over a shared passage ("[1~3] 다음 글을 읽고 물음에 답하시오.");
// `showTitle` prints the title centred over the text, as a titled passage on a paper.
// `kind="question"` lays the same tools over a question that has no passage: its sentence,
// figure and table become the text box, so every question on the attempt screen takes notes.
export default function ReadingPassage({ title, showTitle = false, instruction, className, storageKey, kind = 'passage', children }) {
  const shared = useContext(PassageToolsContext);
  const fallback = useRef(null);
  const tools = shared ?? (fallback.current ??= createPassageTools());
  useSyncExternalStore(tools.subscribe, tools.version, tools.version);
  const content = useRef(null);
  const rememberedSelection = useRef(null);
  const sheetRef = useRef(emptySheet);
  const noteRef = useRef('');
  const [size, setSize] = useState(18);
  const [note, setNote] = useState('');
  const [sheet, setSheet] = useState(emptySheet);
  const [showNote, setShowNote] = useState(false);
  const [supportsHighlight, setSupportsHighlight] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const [inkStored, setInkStored] = useState(true);
  const [inkFull, setInkFull] = useState(false);
  const [boxWidth, setBoxWidth] = useState(0);
  const storage = storageKey && 'qb:exam-passage:' + storageKey;
  const inkKey = storage && inkStorageKey(storage);
  const tool = storage ? tools.tool() : 'select';
  const drawing = tool !== 'select';
  const question = kind === 'question';
  const noun = question ? '문제' : '지문';
  const Root = question ? 'div' : 'aside';

  function saveMarks(marks, value) {
    try { localStorage.setItem(storage, JSON.stringify({ note: value, marks })); } catch {}
  }

  // Shows a sheet (after a new mark or stroke, an undo or a redo) and saves the part that changed.
  function show(next) {
    const previous = sheetRef.current;
    sheetRef.current = next;
    setSheet(next);
    if (!storage) return;
    if (next.marks !== previous.marks) saveMarks(next.marks, noteRef.current);
    if (next.strokes !== previous.strokes) {
      let stored;
      try { stored = writePassageInk(window.localStorage, inkKey, next.strokes); } catch { stored = false; }
      setInkStored(stored);
      if (next.strokes.length < previous.strokes.length) setInkFull(false);
    }
  }

  function commit(next) {
    if (storage) tools.record(storage, sheetRef.current, next);
    show(next);
  }

  function markSelection(useRemembered) {
    if (!supportsHighlights()) return false;
    const mark = selectedOffsets(content.current) || (useRemembered ? rememberedSelection.current : null);
    const current = sheetRef.current;
    if (!mark || current.marks.length >= markLimit) return false;
    commit({ ...current, marks: [...current.marks, mark] });
    window.getSelection()?.removeAllRanges();
    rememberedSelection.current = null;
    setHasSelection(false);
    return true;
  }

  useEffect(() => {
    try {
      const previous = Number(localStorage.getItem('qb:exam-reading-size'));
      if (textSizes.includes(previous)) setSize(previous);
    } catch {}
    if (!storage) return;
    const saved = readSaved(storage);
    noteRef.current = saved.note;
    setNote(saved.note);
    let strokes = [];
    try { strokes = readPassageInk(window.localStorage, inkKey); } catch {}
    const initial = tools.sheet(storage) ?? { marks: saved.marks, strokes };
    sheetRef.current = initial;
    setSheet(initial);
    setSupportsHighlight(supportsHighlights());
    // show and markSelection read only refs and this render's storage keys, so the handle stays valid.
    return tools.mount(storage, { apply: show, markSelection: () => markSelection(false) }, initial);
  }, [storage, inkKey, tools]);

  useEffect(() => {
    if (!supportsHighlight) return;
    function track() {
      const next = selectedOffsets(content.current);
      rememberedSelection.current = next;
      setHasSelection(Boolean(next));
    }
    document.addEventListener('selectionchange', track);
    return () => document.removeEventListener('selectionchange', track);
  }, [supportsHighlight]);

  useEffect(() => {
    if (!storage || !content.current || !supportsHighlight) return;
    const owner = content.current;
    highlightRangesByPassage.set(owner, highlightRanges(owner, sheet.marks));
    paintHighlights();
    return () => {
      highlightRangesByPassage.delete(owner);
      paintHighlights();
    };
  }, [storage, supportsHighlight, sheet.marks]);

  // The text box's width in em, to warn when strokes were drawn at another width.
  useEffect(() => {
    const node = content.current;
    if (!storage || !node) return;
    const observer = new ResizeObserver(([entry]) => {
      const fontSize = parseFloat(getComputedStyle(node).fontSize);
      if (fontSize > 0) setBoxWidth(inkBoxWidth(entry.contentRect.width, fontSize));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [storage]);

  function updateSize(index) {
    const target = textSizes[index];
    if (!target) return;
    setSize(target);
    try { localStorage.setItem('qb:exam-reading-size', String(target)); } catch {}
  }

  function updateNote(value) {
    noteRef.current = value;
    setNote(value);
    if (storage) saveMarks(sheetRef.current.marks, value);
  }

  const sizeIndex = textSizes.indexOf(size);
  const canUndo = Boolean(storage) && tools.canUndo(storage);
  const canRedo = Boolean(storage) && tools.canRedo(storage);
  const offWidth = inkWidthChanged(sheet.strokes, boxWidth);
  const notice = !inkStored ? '브라우저 저장 공간에 필기를 기록하지 못했습니다.' :
    inkFull ? `이 ${noun}에는 필기를 더 저장할 수 없습니다. 지우개로 일부를 지운 뒤 써 주세요.` :
    offWidth ? '화면 폭이나 글자 크기가 필기할 때와 달라 일부 필기가 글자와 어긋날 수 있습니다.' : '';
  // The reading size is set on the whole passage so its title scales with the text.
  return (
    <Root className={'qb-exam-passage qb-reading-passage' + (question ? ' qb-reading-question' : '') + (className ? ' ' + className : '')}
      aria-label={question ? undefined : title} style={{ '--qb-reading-size': size + 'px' }}>
      {instruction && <p className="qb-reading-instruction">{instruction}</p>}
      {!showTitle && !question && <h4 className="qb-visually-hidden">{title}</h4>}
      <div className="qb-reading-toolbar">
        {!!storage && <div className="qb-reading-marks">
          <div className="qb-exam-inline-actions" role="group" aria-label="필기 도구">
            {passageToolOptions.map(([value, label, Icon, keys, hint]) => <button
              key={value} type="button" className="qb-exam-button qb-exam-note-tool qb-reading-tool" aria-pressed={tool === value}
              aria-keyshortcuts={keys} title={hint} onClick={() => tools.setTool(value)}
            ><Icon size={15} aria-hidden="true" /><span>{label}</span></button>)}
          </div>
          <div className="qb-exam-inline-actions">
            {supportsHighlight && <button type="button" className="qb-exam-button qb-reading-mark" disabled={!hasSelection || sheet.marks.length >= markLimit}
              aria-keyshortcuts="H" title="선택한 글 표시 (H)" onPointerDown={event => event.preventDefault()} onClick={() => markSelection(true)}><TextSelect size={15} aria-hidden="true" /><span>선택한 글 표시</span></button>}
            <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="되돌리기" title="되돌리기 (Ctrl/⌘+Z)"
              aria-keyshortcuts="Control+Z Meta+Z" disabled={!canUndo} onClick={() => tools.undo(storage)}><Undo2 size={15} /></button>
            <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="다시 실행" title="다시 실행 (Ctrl/⌘+Shift+Z, Ctrl+Y)"
              aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" disabled={!canRedo} onClick={() => tools.redo(storage)}><Redo2 size={15} /></button>
          </div>
        </div>}
        <div className="qb-exam-inline-actions qb-reading-view" aria-label={`${noun} 읽기 도구`}>
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label={`${noun} 글자 작게`} disabled={sizeIndex === 0} onClick={() => updateSize(sizeIndex - 1)}><Minus size={15} /></button>
          <span className="qb-reading-fontsize" aria-label={`${noun} 글자 크기 ${size}`}>{size}</span>
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label={`${noun} 글자 크게`} disabled={sizeIndex === textSizes.length - 1} onClick={() => updateSize(sizeIndex + 1)}><Plus size={15} /></button>
          {!!storage && <button type="button" className="qb-exam-button" aria-expanded={showNote} onClick={() => setShowNote(value => !value)}><NotebookPen size={15} /> 메모</button>}
        </div>
      </div>
      {notice && <p className="qb-reading-notice" role="status">{notice}</p>}
      {showTitle && <h4 className="qb-reading-title">{title}</h4>}
      <div ref={content} className="qb-reading-content" data-drawing={drawing || undefined}>
        {children}
        {!!storage && <PassageInkLayer strokes={sheet.strokes} size={size} tool={tool}
          onChange={strokes => commit({ ...sheetRef.current, strokes })} onFull={() => setInkFull(true)} />}
      </div>
      {showNote && <label className="qb-exam-field qb-reading-note">내 메모
        <textarea rows={4} maxLength={6000} value={note} onChange={event => updateNote(event.target.value)} placeholder={`이 ${noun}에 대한 생각을 적어 두세요.`} />
        <small>이 브라우저에만 저장됩니다.</small>
      </label>}
    </Root>
  );
}
