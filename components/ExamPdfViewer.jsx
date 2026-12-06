'use client';

import { Fragment, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Eraser, FileText, Hand, Highlighter, Minus, PenLine, Plus, Redo2, Undo2 } from 'lucide-react';
import PdfAnnotationLayer, { PdfAnnotationDisplay } from './PdfAnnotationLayer.jsx';
import PenColorPicker from './PenColorPicker.jsx';
import { DEFAULT_HIGHLIGHT_COLOR, DEFAULT_PEN_COLOR, HIGHLIGHT_COLORS, readSavedHighlightColor, readSavedPenColor, saveHighlightColor, savePenColor } from './inkColors.js';
import { annotationStorageKey, readPageNotes } from './pdfAnnotations.js';
import { attemptShortcut, isTypingTarget } from './examShortcuts.js';
import FingerInkToggle from './FingerInkToggle.jsx';
import { holdStylus, notePen, startOn, stylusStarts } from './touchInk.js';
import './exam-document-view.css';

const zoomLevels = [65, 80, 100, 125, 150, 175, 200, 250, 300];
const renderLimit = 8_000_000;
const noteOptions = [
  ['pan', '이동', Hand, 'V Escape', '이동 (V 또는 Esc): 펜슬을 대면 바로 펜으로 써집니다'],
  ['pen', '펜', PenLine, 'P', '펜 (P)'],
  ['highlight', '형광펜', Highlighter, 'H', '형광펜 (H)'],
  ['erase', '지우개', Eraser, 'E', '지우개 (E)'],
];

// controlRef lets the attempt screen drive the note tools with its window-wide shortcuts.
export default function ExamPdfViewer({ url, requestedPage, jumpKey, title = '문제지 PDF', annotationKey, reviewNotes, controlRef }) {
  const [pdfDocument, setDocument] = useState(null);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(100);
  const [fitPage, setFitPage] = useState(false);
  const [viewportSize, setViewportSize] = useState({width: 0, height: 0});
  const [rendered, setRendered] = useState(null);
  const [tool, setTool] = useState('pan');
  const [penColor, setPenColor] = useState(DEFAULT_PEN_COLOR);
  const [highlightColor, setHighlightColor] = useState(DEFAULT_HIGHLIGHT_COLOR);
  const [undoState, setUndoState] = useState(null);
  const [storageState, setStorageState] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [renderError, setRenderError] = useState('');
  const [lock, setLock] = useState(null);
  const [password, setPassword] = useState('');
  const [loadingPage, setLoadingPage] = useState(false);
  const viewport = useRef(null);
  const canvasMount = useRef(null);
  const previousFrame = useRef(null);
  const notesHistory = useRef(new Map());
  const undoNotes = useRef(null);
  const panDrag = useRef(null);
  const sheet = useRef(null);
  const pages = pdfDocument?.numPages ?? 0;
  const noteKey = annotationKey && rendered ? annotationStorageKey(annotationKey, rendered.page) : null;
  const reviewStrokes = reviewNotes && rendered ? readPageNotes(reviewNotes.storage, annotationStorageKey(reviewNotes.attemptId, rendered.page)) : null;
  const canUndo = noteKey && undoState?.key === noteKey && undoState.enabled;
  const canRedo = noteKey && undoState?.key === noteKey && undoState.redo;
  const notesReady = Boolean(noteKey) && !loadingPage;
  const storageFailed = noteKey && storageState?.key === noteKey && !storageState.stored;

  useEffect(() => {
    setPenColor(readSavedPenColor());
    setHighlightColor(readSavedHighlightColor());
  }, []);

  // Picking a colour also picks its tool, ready to write with it.
  function pickPenColor(color) {
    setPenColor(color);
    savePenColor(color);
    if (notesReady) setTool('pen');
  }

  function pickHighlightColor(color) {
    setHighlightColor(color);
    saveHighlightColor(color);
    if (notesReady) setTool('highlight');
  }

  useEffect(() => {
    let active = true;
    let task;
    setDocument(null);
    setLock(null);
    setPassword('');
    setLoadError('');
    setRenderError('');
    setRendered(null);
    previousFrame.current = null;
    canvasMount.current?.replaceChildren();
    import('pdfjs-dist/build/pdf.min.mjs').then(async pdfjs => {
      if (!active) return;
      const assets = '/api/pdf-assets/' + pdfjs.version + '/';
      pdfjs.GlobalWorkerOptions.workerSrc = assets + 'worker.mjs';
      task = pdfjs.getDocument({
        url,
        cMapUrl: assets + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: assets + 'standard_fonts/',
        wasmUrl: assets + 'wasm/',
        iccUrl: assets + 'iccs/',
        disableAutoFetch: true,
        disableStream: true,
        rangeChunkSize: 128 * 1024,
        isEvalSupported: false,
        enableXfa: false,
      });
      task.onPassword = (verify, reason) => {
        if (!active) return;
        setPassword('');
        setLock({ verify, incorrect: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD });
      };
      const loaded = await task.promise;
      if (!active) return;
      setLock(null);
      setDocument(loaded);
    }).catch(error => {
      if (!active) return;
      setLock(null);
      setLoadError(error.status === 403 || error.status === 404
        ? '이 PDF를 볼 권한이 없거나 파일을 찾을 수 없습니다.'
        : 'PDF 미리보기를 열지 못했습니다. 파일을 내려받아 확인할 수 있습니다.');
    });
    return () => {
      active = false;
      task?.destroy().catch(() => {});
    };
  }, [url]);

  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      const height = Math.floor(entry.contentRect.height);
      setViewportSize(current => current.width === width && current.height === height ? current : {width, height});
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pages) return;
    if (Number.isInteger(requestedPage) && requestedPage >= 1) {
      setPage(Math.min(pages, requestedPage));
    } else {
      setPage(current => Math.min(pages, current));
    }
  }, [pages, requestedPage, jumpKey]);

  useEffect(() => setPageInput(String(page)), [page]);

  useEffect(() => {
    const {width, height} = viewportSize;
    if (!pdfDocument || !width || page > pdfDocument.numPages) return;
    let active = true;
    let render;
    setLoadingPage(true);
    setRenderError('');
    pdfDocument.getPage(page).then(async pdfPage => {
      if (!active) return;
      const size = pdfPage.getViewport({ scale: 1 });
      const aspect = size.height / size.width;
      const fitWidth = Math.max(0, width - 16);
      const layoutWidth = fitPage ? Math.min(fitWidth, Math.max(0, height - 16) / aspect) : fitWidth * zoom / 100;
      const layoutHeight = layoutWidth * aspect;
      if (!Number.isFinite(layoutHeight) || layoutWidth <= 0 || layoutHeight <= 0) {
        throw new Error('Invalid PDF page size');
      }
      const density = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(renderLimit / (layoutWidth * layoutHeight)), 8192 / Math.max(layoutWidth, layoutHeight));
      const scale = layoutWidth * density / size.width;
      const frame = pdfPage.getViewport({ scale });
      const canvas = window.document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(frame.width));
      canvas.height = Math.max(1, Math.floor(frame.height));
      canvas.style.width = layoutWidth + 'px';
      canvas.style.height = layoutHeight + 'px';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', title + ' ' + page + '쪽');
      render = pdfPage.render({ canvas, viewport: frame });
      await render.promise;
      if (active) {
        const view = viewport.current;
        const previous = previousFrame.current;
        const samePage = previous?.page === page;
        const top = samePage && view ? view.scrollTop * layoutHeight / previous.height : 0;
        const left = samePage && view ? view.scrollLeft * layoutWidth / previous.width : 0;
        canvasMount.current?.replaceChildren(canvas);
        previousFrame.current = {page, width: layoutWidth, height: layoutHeight};
        setRendered({page, aspect});
        view?.scrollTo({top, left});
      }
    }).catch(() => {
      if (active) setRenderError('이 페이지를 그리지 못했습니다.');
    }).finally(() => {
      if (active) setLoadingPage(false);
    });
    return () => {
      active = false;
      render?.cancel();
    };
  }, [pdfDocument, page, title, viewportSize, zoom, fitPage]);

  function changePage(next) {
    const value = Number(next);
    if (!Number.isInteger(value) || value < 1 || value > pages) {
      setPageInput(String(page));
      return;
    }
    setPage(value);
  }

  // A stylus dragging over the page writes instead of scrolling it.
  useEffect(() => {
    const node = sheet.current;
    if (!annotationKey || !node) return;
    node.addEventListener('touchstart', holdStylus, { passive: false });
    return () => node.removeEventListener('touchstart', holdStylus);
  }, [annotationKey]);

  function beginPan(event) {
    if (annotationKey) notePen(event);
    // A stylus put down while the move tool is on switches to the pen and writes at once.
    if (tool === 'pan' && notesReady && stylusStarts(event)) {
      const layer = event.currentTarget.querySelector(':scope > .qb-exam-pdf-notes');
      if (layer) {
        event.preventDefault();
        flushSync(() => setTool('pen'));
        startOn(layer, event.nativeEvent);
        return;
      }
    }
    const view = viewport.current;
    if (!view || tool !== 'pan' || event.pointerType !== 'mouse' || event.button !== 0 ||
        (view.scrollWidth <= view.clientWidth && view.scrollHeight <= view.clientHeight)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    panDrag.current = {pointer: event.pointerId, x: event.clientX, y: event.clientY, top: view.scrollTop, left: view.scrollLeft};
  }

  function movePan(event) {
    const drag = panDrag.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    const view = viewport.current;
    if (view) view.scrollTo({left: drag.left - event.clientX + drag.x, top: drag.top - event.clientY + drag.y});
  }

  function endPan(event) {
    if (panDrag.current?.pointer === event.pointerId) panDrag.current = null;
  }

  // Each returns true when it changed something, so a caller knows to swallow the key.
  const notes = {
    undo: () => notesReady && Boolean(undoNotes.current?.undo()),
    redo: () => notesReady && Boolean(undoNotes.current?.redo()),
    tool(next, toggle) {
      const target = toggle && tool === next ? 'pan' : next;
      if (!notesReady || target === tool) return false;
      setTool(target);
      return true;
    },
  };
  useImperativeHandle(controlRef, () => notes);

  function shortcut(event) {
    if (!annotationKey || event.defaultPrevented || event.isComposing || event.keyCode === 229 || isTypingTarget(event.target)) return;
    const action = attemptShortcut(event);
    if (!action || (event.repeat && action.type !== 'undo' && action.type !== 'redo')) return;
    let handled = false;
    if (action.type === 'undo' || action.type === 'redo') handled = notes[action.type]();
    else if (action.type === 'highlight') handled = notes.tool('highlight', true);
    else if (action.type === 'tool') handled = notes.tool(action.tool === 'select' ? 'pan' : action.tool, action.toggle);
    if (handled) event.preventDefault();
  }

  const zoomIndex = zoomLevels.indexOf(zoom);
  return (
    <section className="qb-exam-panel qb-exam-pdf-view" aria-label={title} onKeyDown={shortcut}>
      <div className="qb-exam-pdf-toolbar">
        <h3><FileText size={17} /> {title}</h3>
        <a className="qb-exam-button qb-exam-icon-button" href={url} download title="원본 PDF 다운로드" aria-label={title + ' 다운로드'}><Download size={17} /></a>
      </div>
      {pages > 0 && <div className="qb-exam-pdf-controls">
        <div className="qb-exam-inline-actions">
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="이전 페이지" disabled={page <= 1} onClick={() => changePage(page - 1)}><ChevronLeft size={17} /></button>
          <form className="qb-exam-pdf-page" onSubmit={event => { event.preventDefault(); changePage(pageInput); }}>
            <input type="text" inputMode="numeric" aria-label="PDF 페이지 번호" value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={() => changePage(pageInput)} />
            <span> / {pages}</span>
          </form>
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="다음 페이지" disabled={page >= pages} onClick={() => changePage(page + 1)}><ChevronRight size={17} /></button>
        </div>
        <div className="qb-exam-inline-actions" aria-label="확대·축소">
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="축소" disabled={!fitPage && zoomIndex === 0} onClick={() => {setZoom(fitPage ? 80 : zoomLevels[zoomIndex - 1]); setFitPage(false);}}><Minus size={17} /></button>
          <button type="button" className="qb-exam-button" aria-label="너비에 맞추기" aria-pressed={!fitPage && zoom === 100} title="너비에 맞추기" onClick={() => {setZoom(100); setFitPage(false);}}>{fitPage ? '너비 맞춤' : zoom + '%'}</button>
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="확대" disabled={!fitPage && zoomIndex === zoomLevels.length - 1} onClick={() => {setZoom(fitPage ? 100 : zoomLevels[zoomIndex + 1]); setFitPage(false);}}><Plus size={17} /></button>
          <button type="button" className="qb-exam-button qb-exam-pdf-page-fit" aria-pressed={fitPage} onClick={() => setFitPage(true)}>한 페이지</button>
        </div>
      </div>}
      {annotationKey && pages > 0 && <div className="qb-exam-pdf-note-toolbar">
        <div className="qb-exam-inline-actions" role="group" aria-label="PDF 필기 도구">
          {noteOptions.map(([value, label, Icon, keys, hint]) => <Fragment key={value}>
            <button
              type="button" className="qb-exam-button qb-exam-note-tool" aria-pressed={tool === value}
              aria-keyshortcuts={keys} title={hint} disabled={!notesReady} onClick={() => setTool(value)}
            ><Icon size={16} /> {label}</button>
            {value === 'pen' && <PenColorPicker color={penColor} onPick={pickPenColor} disabled={!notesReady} />}
            {value === 'highlight' && <PenColorPicker kind="highlight" colors={HIGHLIGHT_COLORS} label="형광펜 색" color={highlightColor} onPick={pickHighlightColor} disabled={!notesReady} />}
          </Fragment>)}
          <FingerInkToggle />
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="필기 실행 취소" aria-keyshortcuts="Control+Z Meta+Z" title="필기 실행 취소 (Ctrl/⌘+Z)" disabled={!canUndo || loadingPage} onClick={() => undoNotes.current?.undo()}><Undo2 size={17} /></button>
          <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="필기 다시 실행" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" title="필기 다시 실행 (Ctrl/⌘+Shift+Z, Ctrl+Y)" disabled={!canRedo || loadingPage} onClick={() => undoNotes.current?.redo()}><Redo2 size={17} /></button>
        </div>
        <small role={storageFailed ? 'status' : undefined}>{storageFailed ? '브라우저 저장 공간에 필기를 기록하지 못했습니다.' : '필기는 이 브라우저에 저장됩니다.'}</small>
      </div>}
      <div ref={viewport} className="qb-exam-pdf-viewport" tabIndex={0} aria-label="PDF 화면" aria-busy={loadingPage || (!pdfDocument && !loadError && !lock)}>
        {lock && <form className="qb-exam-pdf-message qb-exam-stack" onSubmit={event => {
          event.preventDefault();
          const supplied = password;
          setPassword('');
          lock.verify(supplied);
        }}>
          <label className="qb-exam-field">PDF 비밀번호<input type="password" required autoComplete="off" value={password} onChange={event => setPassword(event.target.value)} /></label>
          <p>{lock.incorrect ? '비밀번호가 맞지 않습니다.' : '보호된 PDF를 열려면 비밀번호를 입력하세요.'}</p>
          <button className="qb-exam-button qb-exam-primary">PDF 열기</button>
        </form>}
        {(loadError || renderError) && <p className="qb-exam-pdf-message" role="alert">{loadError || renderError}</p>}
        {!pdfDocument && !loadError && !lock && <p className="qb-exam-pdf-message" role="status">PDF를 불러오는 중입니다.</p>}
        <div className="qb-exam-pdf-canvas" hidden={!pdfDocument || Boolean(renderError)}>
          <div ref={sheet} className="qb-exam-pdf-sheet" data-pan={tool === 'pan'} onPointerDown={beginPan} onPointerMove={movePan}
            onPointerUp={endPan} onPointerCancel={endPan} onLostPointerCapture={endPan}>
            <div ref={canvasMount} />
            {noteKey && <PdfAnnotationLayer key={noteKey} noteKey={noteKey} history={notesHistory} aspect={rendered.aspect}
              tool={tool} color={penColor} highlightColor={highlightColor} loading={loadingPage} undoRef={undoNotes} onUndo={setUndoState} onStored={setStorageState} />}
            {reviewStrokes && <PdfAnnotationDisplay aspect={rendered.aspect} strokes={reviewStrokes} />}
          </div>
        </div>
      </div>
    </section>
  );
}
