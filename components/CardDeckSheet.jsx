'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownUp, Download, Eye, EyeOff, Layers3, Library, Printer, Search, Star, Volume2, X } from 'lucide-react';
import { speakCard } from './FlashcardStudy.jsx';
import './card-deck-sheet.css';

const collator = new Intl.Collator(['ko-KR', 'en'], { sensitivity: 'base', numeric: true });
const searchable = (value) => String(value ?? '').normalize('NFKC').toLocaleLowerCase().trim().replace(/\s+/g, ' ');

function csvCell(text) {
  const value = /^[\s\uFEFF]*[=+@-]/u.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + value.replaceAll('"', '""') + '"';
}

function downloadDeck(title, cards) {
  const rows = [['front', 'back', 'pronunciation', 'example'], ...cards.map(({ card }) => [card.front, card.back, card.pronunciation || '', card.example || ''])];
  const content = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = (title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || '카드') + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function withValue(current, id, value) {
  const next = new Set(current);
  if (value) next.add(id);
  else next.delete(id);
  return next;
}

function SheetButton({ children, icon, primary, className, ...props }) {
  const Icon = icon;
  const classes = ['qb-deck-button', primary && 'qb-deck-primary', className].filter(Boolean).join(' ');
  return <button type="button" {...props} className={classes}>{Icon && <Icon size={16} aria-hidden="true" />}{children}</button>;
}

function CardFace({ index, face, text, concealed }) {
  const [shown, setShown] = useState(false);
  if (!concealed) return <span>{text}</span>;
  return <button
    type="button"
    className="qb-deck-face"
    aria-label={String(index + 1) + '번 ' + face + (shown ? ' 다시 가리기' : ' 보기')}
    aria-pressed={shown}
    onClick={() => setShown(!shown)}
  >
    {shown ? text : <><Eye size={15} aria-hidden="true" /> <span>보기</span></>}
  </button>;
}

function DeckPrintSheet({ material, cards, conceal }) {
  return <section className="qb-deck-print-sheet" aria-hidden="true">
    <header><h2>{material.title}</h2><p>{cards.length}개 카드</p></header>
    <table>
      <thead><tr><th scope="col">번호</th><th scope="col">단어 · 질문</th><th scope="col">뜻 · 정답</th></tr></thead>
      <tbody>{cards.map(({ card, index }) => <tr key={card.id}>
        <td>{index + 1}</td><td>{!conceal.front && card.front}</td><td>{!conceal.back && card.back}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}

export default function CardDeckSheet({ material, route, api, preview = false, notify = () => {}, onStudy, onFavoriteChange }) {
  const dialog = useRef(null);
  const searchInput = useRef(null);
  const selectAll = useRef(null);
  const writes = useRef(new Set());
  const titleId = useId();
  const searchId = useId();
  const [host, setHost] = useState(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('original');
  const [selection, setSelection] = useState(() => new Set());
  const [conceal, setConceal] = useState({ front: false, back: false });
  const [revealEpoch, setRevealEpoch] = useState({ front: 0, back: 0 });
  const [favorites, setFavorites] = useState(() => new Set());
  const [starredOnly, setStarredOnly] = useState(false);
  const [favoriteState, setFavoriteState] = useState('loading');
  const [favoriteRetry, setFavoriteRetry] = useState(0);
  const [updating, setUpdating] = useState(() => new Set());
  const [starting, setStarting] = useState(false);
  const allowFavorites = !preview && !!route && typeof api === 'function';

  useEffect(() => setHost(document.body), []);

  useEffect(() => {
    if (!allowFavorites || !open) return;
    const controller = new AbortController();
    setFavoriteState('loading');
    api(route + '/favorites', { signal: controller.signal }).then(({ favorites: ids }) => {
      if (!controller.signal.aborted) {
        setFavorites(current => {
          const next = new Set(ids);
          for (const id of writes.current) {
            if (current.has(id)) next.add(id);
            else next.delete(id);
          }
          return next;
        });
        setFavoriteState('ready');
      }
    }).catch(() => {
      if (!controller.signal.aborted) setFavoriteState('error');
    });
    return () => controller.abort();
  }, [allowFavorites, api, route, open, favoriteRetry]);

  const ordered = useMemo(() => {
    const indexed = (material.cards ?? []).map((card, index) => ({
      card,
      index,
      search: searchable([card.front, card.back, card.pronunciation, card.example].filter(Boolean).join(' ')),
    }));
    if (sort !== 'original') {
      const direction = sort === 'ascending' ? 1 : -1;
      indexed.sort((a, b) => direction * collator.compare(a.card.front, b.card.front) || a.index - b.index);
    }
    return indexed;
  }, [material.cards, sort]);

  const terms = searchable(query).split(' ').filter(Boolean);
  const visible = ordered.filter(({ card, search }) =>
    (!starredOnly || favorites.has(card.id)) && terms.every(term => search.includes(term))
  );
  const selected = selection.size ? ordered.filter(({ card }) => selection.has(card.id)) : [];
  const selectedVisibleCount = selected.length ? visible.filter(({ card }) => selection.has(card.id)).length : 0;
  const allVisible = visible.length > 0 && selectedVisibleCount === visible.length;
  const target = selected.length ? selected : visible;

  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selectedVisibleCount > 0 && !allVisible;
  }, [selectedVisibleCount, allVisible]);

  if (!ordered.length) return null;

  function openSheet() {
    dialog.current?.showModal();
    setOpen(true);
    if (window.matchMedia('(pointer: fine)').matches) searchInput.current?.focus();
  }

  function changeVisibleSelection() {
    setSelection(current => {
      const next = new Set(current);
      for (const { card } of visible) {
        if (allVisible) next.delete(card.id);
        else next.add(card.id);
      }
      return next;
    });
  }

  function toggleConceal(side) {
    if (!conceal[side]) setRevealEpoch(current => ({ ...current, [side]: current[side] + 1 }));
    setConceal(current => ({ ...current, [side]: !current[side] }));
  }

  async function toggleFavorite(id) {
    if (favoriteState !== 'ready' || writes.current.has(id)) return;
    const starred = !favorites.has(id);
    writes.current.add(id);
    setFavorites(current => withValue(current, id, starred));
    setUpdating(current => withValue(current, id, true));
    try {
      const result = await api(route + '/favorites/' + encodeURIComponent(id), { method: 'PUT', body: { starred } });
      setFavorites(current => withValue(current, id, result.starred));
      onFavoriteChange?.();
    } catch (error) {
      setFavorites(current => withValue(current, id, !starred));
      notify(error.message, 'error');
    } finally {
      writes.current.delete(id);
      setUpdating(current => withValue(current, id, false));
    }
  }

  async function study() {
    if (starting || !target.length) return;
    setStarting(true);
    try {
      const result = await onStudy(target.map(({ card }) => card.id));
      if (result === true) dialog.current?.close();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setStarting(false);
    }
  }

  function shortcut(event) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    event.stopPropagation();
    searchInput.current?.focus();
  }

  const showCounts = terms.length || starredOnly;
  const hasRowActions = allowFavorites || ordered.some(({ card }) => card.front);
  return <>
    <button className="qb-action" type="button" onClick={openSheet} disabled={!host}><Library size={16} /> 단어장</button>
    {host && createPortal(
      <dialog ref={dialog} className="qb-deck-sheet" aria-labelledby={titleId} onClose={() => setOpen(false)} onKeyDown={shortcut}>
        <div className="qb-deck-screen">
          <header className="qb-deck-header">
            <div><p className="qb-deck-header-type"><Library size={15} aria-hidden="true" /> 단어장</p><h2 id={titleId}>{material.title}</h2></div>
            <SheetButton icon={X} className="qb-deck-icon qb-deck-close" aria-label="단어장 닫기" onClick={() => dialog.current.close()} />
          </header>
          <div className="qb-deck-tools">
            <div className="qb-deck-search">
              <Search size={17} aria-hidden="true" />
              <label className="qb-deck-sr" htmlFor={searchId}>단어·뜻 검색</label>
              <input type="search" id={searchId} ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="단어 또는 뜻 검색" aria-keyshortcuts="/" />
              {query ? <SheetButton icon={X} className="qb-deck-icon" aria-label="검색어 지우기" onClick={() => { setQuery(''); searchInput.current?.focus(); }} /> : <kbd aria-hidden="true">/</kbd>}
            </div>
            <label className="qb-deck-sort">
              <ArrowDownUp size={16} aria-hidden="true" />
              <span className="qb-deck-sr">정렬</span>
              <select value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="original">원래 순서</option>
                <option value="ascending">가나다 · ABC</option>
                <option value="descending">가나다 · ABC 역순</option>
              </select>
            </label>
            {allowFavorites && <SheetButton
              icon={Star}
              className="qb-deck-favorite-filter"
              aria-pressed={starredOnly}
              aria-busy={favoriteState === 'loading'}
              disabled={favoriteState !== 'ready'}
              onClick={() => setStarredOnly(!starredOnly)}
            >즐겨찾기 {favorites.size || ''}</SheetButton>}
            <div className="qb-deck-conceal">
              <SheetButton icon={conceal.front ? EyeOff : Eye} aria-pressed={conceal.front} onClick={() => toggleConceal('front')}>단어 가리기</SheetButton>
              <SheetButton icon={conceal.back ? EyeOff : Eye} aria-pressed={conceal.back} onClick={() => toggleConceal('back')}>뜻 가리기</SheetButton>
            </div>
          </div>
          {allowFavorites && favoriteState === 'error' && <div className="qb-deck-load-error" role="status">
            <span>즐겨찾기를 불러오지 못했습니다.</span><SheetButton onClick={() => setFavoriteRetry(current => current + 1)}>다시 시도</SheetButton>
          </div>}
          <div className="qb-deck-sheet-scroll">
            <table className="qb-deck-table">
              <colgroup><col className="qb-deck-check-col" /><col className="qb-deck-number-col" /><col /><col />{hasRowActions && <col className="qb-deck-row-actions-col" />}</colgroup>
              <thead><tr>
                <th scope="col"><input type="checkbox" ref={selectAll} checked={allVisible} disabled={!visible.length} onChange={changeVisibleSelection} aria-label="표시된 카드 전체 선택" /></th>
                <th scope="col">번호</th>
                <th scope="col">단어 · 질문</th>
                <th scope="col">뜻 · 정답</th>
                {hasRowActions && <th scope="col"><span className="qb-deck-sr">카드 작업</span></th>}
              </tr></thead>
              <tbody>{visible.map(({ card, index }) => {
                const chosen = selection.has(card.id);
                const starred = favorites.has(card.id);
                return <tr key={card.id} className={chosen ? 'qb-deck-selected' : undefined}>
                  <td><input type="checkbox" checked={chosen} onChange={(event) => {
                    const value = event.target.checked;
                    setSelection(current => withValue(current, card.id, value));
                  }} aria-label={String(index + 1) + '번 카드 선택'} /></td>
                  <td className="qb-deck-number">{index + 1}</td>
                  <td className="qb-deck-card-front"><CardFace key={revealEpoch.front} index={index} face="단어" text={card.front} concealed={conceal.front} /></td>
                  <td><CardFace key={revealEpoch.back} index={index} face="뜻" text={card.back} concealed={conceal.back} /></td>
                  {hasRowActions && <td><div className="qb-deck-row-actions">
                    {card.front && <SheetButton icon={Volume2} className="qb-deck-icon" aria-label={String(index + 1) + '번 발음 듣기'} title="발음 듣기" onClick={() => speakCard(card, notify)} />}
                    {allowFavorites && <SheetButton
                      icon={Star}
                      className="qb-deck-icon qb-deck-star"
                      aria-label={String(index + 1) + '번 즐겨찾기' + (starred ? ' 해제' : ' 추가')}
                      title={starred ? '즐겨찾기 해제' : '즐겨찾기 추가'}
                      aria-pressed={starred}
                      disabled={favoriteState !== 'ready' || updating.has(card.id)}
                      onClick={() => toggleFavorite(card.id)}
                    />}
                  </div></td>}
                </tr>;
              })}</tbody>
            </table>
            {!visible.length && <p className="qb-deck-empty" role="status">{terms.length ? '검색어와 일치하는 카드가 없습니다.' : '즐겨찾기한 카드가 없습니다.'}</p>}
          </div>
          <footer className="qb-deck-footer">
            <div className="qb-deck-count">
              <span aria-live="polite">{selected.length ? selected.length + '개 선택' : showCounts ? visible.length + ' / ' + ordered.length + '개 카드' : ordered.length + '개 카드'}</span>
              {!!selected.length && <SheetButton className="qb-deck-clear" onClick={() => setSelection(new Set())}>선택 해제</SheetButton>}
            </div>
            <div className="qb-deck-actions">
              <SheetButton icon={Printer} disabled={!target.length} title="가린 면은 비워서 인쇄합니다" onClick={() => window.print()}>인쇄</SheetButton>
              <SheetButton icon={Download} disabled={!target.length} title="단어, 뜻, 발음을 CSV로 다운로드합니다" onClick={() => downloadDeck(material.title, target)}>CSV</SheetButton>
              {typeof onStudy === 'function' && <SheetButton icon={Layers3} primary disabled={!target.length || starting} onClick={study}>
                {starting ? '여는 중…' : selected.length ? '선택 학습' : showCounts ? '검색 결과 학습' : '학습 시작'}
              </SheetButton>}
            </div>
          </footer>
        </div>
        <DeckPrintSheet material={material} cards={target} conceal={conceal} />
      </dialog>,
      host
    )}
  </>;
}
