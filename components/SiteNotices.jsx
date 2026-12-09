'use client';

// 관리자 공지: the board at the top of 내 클래스, and the administrators' editor on the 관리 page.
// 클래스 공지 use the same board and editor at the top of a class, with the class's endpoint.
import { useCallback, useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, Megaphone, Pencil, Trash2, X } from 'lucide-react';
import { dateInputLimits, inDateRange, DATE_RANGE_MESSAGE } from '../lib/date-input.js';
import './site-notices.css';

const TITLE_MAX = 120;
const BODY_MAX = 2000;
const siteClosedKey = 'qb-notices-closed';
const shownAtOnce = 3;
const refreshAfter = 60_000;

// Links in a notice open in a new tab; everything else is plain text, line breaks kept.
const linkPattern = /https?:\/\/[^\s<>"']+/g;
const trailingPunctuation = /[).,!?;:'"\]}」』>]+$/;

export function NoticeText({ text }) {
  const pieces = [];
  let last = 0;
  for (const match of text.matchAll(linkPattern)) {
    const url = match[0].replace(trailingPunctuation, '');
    if (!url.length) continue;
    if (match.index > last) pieces.push(text.slice(last, match.index));
    pieces.push(<a key={match.index} href={url} target="_blank" rel="noopener noreferrer">{url}</a>);
    last = match.index + url.length;
  }
  if (last < text.length) pieces.push(text.slice(last));
  return pieces;
}

const seoulYear = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric' });
const seoulMoment = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const seoulTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeOf = value => seoulTime.format(new Date(value));
// "12월 8일 오후 3:12", with the year when it is not this year's.
const momentOf = value => seoulYear.format(new Date(value)) === seoulYear.format(new Date()) ? seoulMoment.format(new Date(value)) : timeOf(value);

// A notice someone closed stays closed until whoever posted it changes what it says.
const closedId = notice => `${notice.id}:${notice.updatedAt}`;

function readClosed(closedKey) {
  try {
    const list = JSON.parse(window.localStorage.getItem(closedKey) ?? '[]');
    return Array.isArray(list) ? list.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

const isLong = body => body.length > 140 || body.split('\n').length > 3;

function NoticeCard({ notice, onClose, preview = false, index = 0, fallbackAuthor = '관리자' }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const long = isLong(notice.body);
  // updatedAt moves only when what the notice says changes (not when it is hidden or shown again).
  const edited = new Date(notice.updatedAt) - new Date(notice.createdAt) > 60_000;
  return (
    <article className="qb-notice" data-important={notice.important || undefined} style={{ '--i': index }} aria-labelledby={`${id}-title`}>
      <span className="qb-notice-icon" aria-hidden="true"><Megaphone size={20} strokeWidth={2.1} /></span>
      <div className="qb-notice-text">
        <p className="qb-notice-kicker">
          <b>{notice.important ? '중요 공지' : '공지'}</b>
          <span className="qb-notice-meta">
            <span className="qb-notice-author">{notice.authorName ?? fallbackAuthor}</span>
            <span><span aria-hidden="true">· </span><time dateTime={notice.createdAt} title={`게시 ${timeOf(notice.createdAt)}`}>{momentOf(notice.createdAt)}</time></span>
            {edited && <span><span aria-hidden="true">· </span><time dateTime={notice.updatedAt} title={`수정 ${timeOf(notice.updatedAt)}`}>{momentOf(notice.updatedAt)} 수정</time></span>}
          </span>
        </p>
        <h2 id={`${id}-title`}>{notice.title}</h2>
        {notice.body && <div id={`${id}-body`} className="qb-notice-body" data-clamped={long && !open ? true : undefined}><NoticeText text={notice.body} /></div>}
        {long && <button type="button" className="qb-notice-more" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(value => !value)}>
          {open ? <>접기 <ChevronUp size={15} aria-hidden="true" /></> : <>자세히 보기 <ChevronDown size={15} aria-hidden="true" /></>}
        </button>}
      </div>
      {!preview && <button type="button" className="qb-notice-close" aria-label={`'${notice.title}' 공지 닫기`} title="닫기" onClick={() => onClose(notice)}><X size={17} /></button>}
    </article>
  );
}

// The notices up now, at the top of 내 클래스 (or of a class). Asked again when the page is shown
// after a while away, and when version changes (a teacher changed the class's notices).
export function NoticeBoard({ api, endpoint = '/api/notices', closedKey = siteClosedKey, label = '공지', fallbackAuthor, version = 0 }) {
  const [notices, setNotices] = useState([]);
  const [closed, setClosed] = useState([]);
  const [all, setAll] = useState(false);

  useEffect(() => setClosed(readClosed(closedKey)), [closedKey]);
  useEffect(() => setNotices([]), [endpoint]);
  useEffect(() => {
    const controller = new AbortController();
    let asked = 0;
    async function load() {
      asked = Date.now();
      try {
        const data = await api(endpoint, { signal: controller.signal });
        // Teachers get every notice of their class: the board shows those up now, important first.
        const up = data.notices.filter(notice => notice.shown !== false);
        if (!controller.signal.aborted) setNotices([...up.filter(notice => notice.important), ...up.filter(notice => !notice.important)]);
      } catch {
        // A notice is not worth an error message: the board stays as it was until the next look.
      }
    }
    function shown() {
      if (document.visibilityState === 'visible' && Date.now() - asked > refreshAfter) load();
    }
    load();
    document.addEventListener('visibilitychange', shown);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', shown);
    };
  }, [api, endpoint, version]);

  const open = notices.filter(notice => !closed.includes(closedId(notice)));
  if (!open.length) return null;

  function close(notice) {
    // Only notices still up are kept, so the list never grows past what the board shows.
    const next = [...closed.filter(item => notices.some(entry => closedId(entry) === item)), closedId(notice)];
    setClosed(next);
    try {
      window.localStorage.setItem(closedKey, JSON.stringify(next));
    } catch {
      // Not kept: the notice comes back on the next visit.
    }
  }

  const listed = all ? open : open.slice(0, shownAtOnce);
  return (
    <section className="qb-notices" aria-label={label}>
      {listed.map((notice, index) => <NoticeCard key={notice.id} notice={notice} index={index} onClose={close} fallbackAuthor={fallbackAuthor} />)}
      {open.length > shownAtOnce && <button type="button" className="qb-notice-all" aria-expanded={all} onClick={() => setAll(value => !value)}>
        {all ? <>공지 접기 <ChevronUp size={15} aria-hidden="true" /></> : <>공지 {open.length - shownAtOnce}개 더 보기 <ChevronDown size={15} aria-hidden="true" /></>}
      </button>}
    </section>
  );
}

// datetime-local text in Korean time, and back.
const inputTime = value => value ? new Date(new Date(value).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16) : '';
const isoTime = input => input ? new Date(`${input}+09:00`).toISOString() : null;

const emptyForm = { title: '', body: '', important: false, endsAt: '' };
const formOf = notice => ({ title: notice.title, body: notice.body, important: notice.important, endsAt: inputTime(notice.endsAt) });

function statusOf(notice) {
  if (!notice.visible) return ['숨김', ''];
  if (!notice.shown) return ['기간 끝남', ''];
  return ['표시 중', 'qb-status-active'];
}

const siteHint = '올린 공지는 모든 사용자의 내 클래스 맨 위에 보여요. 중요 공지는 눈에 띄는 색으로 맨 앞에 놓입니다. 주소(https://…)를 쓰면 링크가 돼요.';

// The editor: write a notice, change it, hide or show it again, or delete it. The administrators'
// by default; a class's teachers pass the class's endpoint and words.
export function NoticePanel({
  api, notify, authorName, endpoint = '/api/admin/notices', heading = '공지', hint = siteHint,
  postedMessage = '공지를 올렸습니다. 모든 사용자의 내 클래스 맨 위에 보여요.', fallbackAuthor, onChange, actions,
}) {
  const id = useId();
  const [notices, setNotices] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(null);

  const load = useCallback(() => api(endpoint).then(result => {
    setNotices(result.notices);
    setLoadError('');
  }).catch(error => setLoadError(error.message || '공지를 불러오지 못했습니다.')), [api, endpoint]);
  useEffect(() => { load(); }, [load]);

  const change = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const reset = () => {
    setEditing(null);
    setForm(emptyForm);
  };
  const replace = notice => setNotices(current => current.map(item => item.id === notice.id ? notice : item));

  async function save(event) {
    event.preventDefault();
    if (form.endsAt && !inDateRange(form.endsAt)) {
      notify(DATE_RANGE_MESSAGE, 'error');
      return;
    }
    setBusy(true);
    try {
      const body = { title: form.title, body: form.body, important: form.important, endsAt: isoTime(form.endsAt) };
      if (editing) {
        const original = notices.find(item => item.id === editing);
        // An end time left as it was is not sent again, so one that has passed does not stop the save.
        if (original && inputTime(original.endsAt) === form.endsAt) delete body.endsAt;
        const { notice } = await api(`${endpoint}/${editing}`, { method: 'PATCH', body });
        replace(notice);
        notify('공지를 고쳤습니다.');
      } else {
        const { notice } = await api(endpoint, { method: 'POST', body });
        setNotices(current => [notice, ...current]);
        notify(postedMessage);
      }
      reset();
      onChange?.();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggle(notice) {
    setBusy(true);
    try {
      const { notice: next } = await api(`${endpoint}/${notice.id}`, { method: 'PATCH', body: { visible: !notice.visible } });
      replace(next);
      onChange?.();
      notify(next.visible ? '공지를 다시 보이게 했습니다.' : '공지를 숨겼습니다.');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(notice) {
    setBusy(true);
    try {
      await api(`${endpoint}/${notice.id}`, { method: 'DELETE' });
      setNotices(current => current.filter(item => item.id !== notice.id));
      onChange?.();
      if (editing === notice.id) reset();
      notify('공지를 삭제했습니다.');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  function edit(notice) {
    setEditing(notice.id);
    setForm(formOf(notice));
    setConfirming(null);
    document.getElementById(`${id}-title-input`)?.focus({ preventScroll: true });
    document.getElementById(`${id}-form`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  const original = editing ? notices?.find(item => item.id === editing) : null;
  const now = new Date().toISOString();
  const draft = {
    id: 'preview', title: form.title.trim() || '공지 제목', body: form.body.trim(), important: form.important,
    authorName: original ? original.authorName : authorName, createdAt: original?.createdAt ?? now,
    updatedAt: original && (original.title !== form.title.trim() || original.body !== form.body.trim() || original.important !== form.important) ? now : original?.updatedAt ?? now,
  };
  return (
    <section className="qb-panel qb-people-panel qb-notice-admin" aria-labelledby={`${id}-heading`}>
      <header>
        <h2 id={`${id}-heading`}><Megaphone size={19} aria-hidden="true" /> {heading}</h2>
        <span className="qb-notice-admin-actions">
          {notices && <span className="qb-status">{notices.filter(item => item.shown).length}개 표시 중</span>}
          {actions}
        </span>
      </header>
      <p className="qb-hint">{hint}</p>
      <form id={`${id}-form`} className="qb-form qb-notice-form" onSubmit={save}>
        {editing && <p className="qb-notice-editing"><Pencil size={15} aria-hidden="true" /> 공지를 고치는 중이에요.</p>}
        <label>제목
          <input id={`${id}-title-input`} value={form.title} onChange={event => change('title', event.target.value)} required maxLength={TITLE_MAX} autoComplete="off" />
        </label>
        <label><span>내용 <small>(선택 · {form.body.length.toLocaleString('ko-KR')}/{BODY_MAX.toLocaleString('ko-KR')}자)</small></span>
          <textarea value={form.body} onChange={event => change('body', event.target.value)} rows={4} maxLength={BODY_MAX} />
        </label>
        <div className="qb-notice-options">
          <label className="qb-notice-check">
            <input type="checkbox" checked={form.important} onChange={event => change('important', event.target.checked)} />
            <span><b>중요 공지</b><small>눈에 띄는 색으로 다른 공지보다 앞에 보여요.</small></span>
          </label>
          <label className="qb-notice-end"><span>자동으로 내릴 때 <small>(선택)</small></span>
            <span className="qb-notice-end-row">
              <input type="datetime-local" {...dateInputLimits} value={form.endsAt} onChange={event => change('endsAt', event.target.value)} />
              {form.endsAt && <button type="button" className="qb-button small" onClick={() => change('endsAt', '')}>지우기</button>}
            </span>
          </label>
        </div>
        <div className="qb-notice-preview" aria-label="미리보기">
          <span>미리보기</span>
          <NoticeCard notice={draft} preview fallbackAuthor={fallbackAuthor} />
        </div>
        <div className="qb-actions">
          <button className="qb-button primary" disabled={busy || !form.title.trim()}>{editing ? '고친 내용 저장' : '공지 올리기'}</button>
          {editing && <button type="button" className="qb-button" onClick={reset}>취소</button>}
        </div>
      </form>

      <h3 className="qb-notice-list-title">올린 공지</h3>
      {!notices ? (loadError
        ? <div className="qb-load-error" role="alert"><p>{loadError}</p><button className="qb-button small" onClick={load}>다시 시도</button></div>
        : <p role="status">공지를 불러오는 중입니다.</p>)
        : !notices.length ? <p className="qb-notice-none">아직 올린 공지가 없어요.</p>
        : <ul className="qb-notice-list">
          {notices.map(notice => {
            const [label, tone] = statusOf(notice);
            return <li key={notice.id} data-editing={editing === notice.id || undefined}>
              <div className="qb-notice-list-text">
                <p><span className={`qb-status ${tone}`}>{label}</span>{notice.important && <span className="qb-status qb-notice-important-chip">중요</span>}<b>{notice.title}</b></p>
                <small>{notice.authorName ?? '알 수 없음(지운 계정)'} · {timeOf(notice.createdAt)} 게시{new Date(notice.updatedAt) - new Date(notice.createdAt) > 60_000 ? ` · ${timeOf(notice.updatedAt)} 수정` : ''}{notice.endsAt ? ` · ${timeOf(notice.endsAt)}에 내림` : ''}</small>
              </div>
              <div className="qb-notice-list-actions">
                {confirming === notice.id ? <>
                  <button type="button" className="qb-button small qb-notice-danger" disabled={busy} onClick={() => remove(notice)}>정말 삭제</button>
                  <button type="button" className="qb-button small" onClick={() => setConfirming(null)}>취소</button>
                </> : <>
                  <button type="button" className="qb-button small" disabled={busy} onClick={() => edit(notice)}><Pencil size={14} aria-hidden="true" /> 수정</button>
                  <button type="button" className="qb-button small" disabled={busy} onClick={() => toggle(notice)}>
                    {notice.visible ? <><EyeOff size={14} aria-hidden="true" /> 숨기기</> : <><Eye size={14} aria-hidden="true" /> 다시 표시</>}
                  </button>
                  <button type="button" className="qb-button small" disabled={busy} onClick={() => setConfirming(notice.id)}><Trash2 size={14} aria-hidden="true" /> 삭제</button>
                </>}
              </div>
            </li>;
          })}
        </ul>}
    </section>
  );
}
