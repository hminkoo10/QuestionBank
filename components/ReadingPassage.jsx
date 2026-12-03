'use client';

import { useEffect, useRef, useState } from 'react';
import { Highlighter, Minus, NotebookPen, Plus, Undo2 } from 'lucide-react';
import './reading-passage.css';

const highlightName = 'qb-exam-reading';
// Every passage on screen (a shared one and a question's own) shares one CSS highlight.
const highlightRangesByPassage = new Map();
function paintHighlights() {
  if (highlightRangesByPassage.size) CSS.highlights.set(highlightName, new Highlight(...[...highlightRangesByPassage.values()].flat()));
  else CSS.highlights.delete(highlightName);
}
const textSizes = [16, 18, 20, 22];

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
    ).slice(0, 120) : [];
    return { note: typeof state?.note === 'string' ? state.note.slice(0, 6000) : '', marks };
  } catch {
    return { note: '', marks: [] };
  }
}

export default function ReadingPassage({ title, storageKey, children }) {
  const content = useRef(null);
  const rememberedSelection = useRef(null);
  const [size, setSize] = useState(18);
  const [annotation, setAnnotation] = useState({ note: '', marks: [] });
  const [showNote, setShowNote] = useState(false);
  const [supportsHighlight, setSupportsHighlight] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const storage = storageKey && 'qb:exam-passage:' + storageKey;

  useEffect(() => {
    try {
      const previous = Number(localStorage.getItem('qb:exam-reading-size'));
      if (textSizes.includes(previous)) setSize(previous);
    } catch {}
    if (!storage) return;
    setAnnotation(readSaved(storage));
    setSupportsHighlight(Boolean(window.CSS?.highlights && window.Highlight));
  }, [storage]);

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
    highlightRangesByPassage.set(owner, highlightRanges(owner, annotation.marks));
    paintHighlights();
    return () => {
      highlightRangesByPassage.delete(owner);
      paintHighlights();
    };
  }, [storage, supportsHighlight, annotation.marks]);

  function updateSize(index) {
    const target = textSizes[index];
    if (!target) return;
    setSize(target);
    try { localStorage.setItem('qb:exam-reading-size', String(target)); } catch {}
  }

  function save(next) {
    setAnnotation(next);
    if (storage) {
      try { localStorage.setItem(storage, JSON.stringify(next)); } catch {}
    }
  }

  function markSelection() {
    const mark = selectedOffsets(content.current) || rememberedSelection.current;
    if (!mark || annotation.marks.length >= 120) return;
    save({ ...annotation, marks: [...annotation.marks, mark] });
    window.getSelection()?.removeAllRanges();
    rememberedSelection.current = null;
    setHasSelection(false);
  }

  const sizeIndex = textSizes.indexOf(size);
  return (
    <aside className="qb-exam-passage qb-reading-passage" aria-label={title}>
      <div className="qb-reading-toolbar">
        <h4>{title}</h4>
        <div className="qb-exam-inline-actions" aria-label="지문 읽기 도구">
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="지문 글자 작게" disabled={sizeIndex === 0} onClick={() => updateSize(sizeIndex - 1)}><Minus size={15} /></button>
          <span className="qb-reading-fontsize" aria-label={`지문 글자 크기 ${size}`}>{size}</span>
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="지문 글자 크게" disabled={sizeIndex === textSizes.length - 1} onClick={() => updateSize(sizeIndex + 1)}><Plus size={15} /></button>
          {!!storage && <button type="button" className="qb-exam-button" aria-expanded={showNote} onClick={() => setShowNote(value => !value)}><NotebookPen size={15} /> 메모</button>}
        </div>
      </div>
      {supportsHighlight && <div className="qb-reading-marks qb-exam-inline-actions">
        <button type="button" className="qb-exam-button" disabled={!hasSelection || annotation.marks.length >= 120} onPointerDown={event => event.preventDefault()} onClick={markSelection}><Highlighter size={15} /> 선택한 글 표시</button>
        <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="마지막 표시 되돌리기" disabled={!annotation.marks.length} onClick={() => save({ ...annotation, marks: annotation.marks.slice(0, -1) })}><Undo2 size={15} /></button>
      </div>}
      <div ref={content} className="qb-reading-content" style={{ '--qb-reading-size': size + 'px' }}>{children}</div>
      {showNote && <label className="qb-exam-field qb-reading-note">내 메모
        <textarea rows={4} maxLength={6000} value={annotation.note} onChange={event => save({ ...annotation, note: event.target.value })} placeholder="이 지문에 대한 생각을 적어 두세요." />
        <small>이 브라우저에만 저장됩니다.</small>
      </label>}
    </aside>
  );
}
