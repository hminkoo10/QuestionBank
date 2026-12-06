'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Download, History, MessageCircle, PlugZap, Search } from 'lucide-react';
import './ai-assistant.css';

const kinds = { chat: ['AI 도우미 질문', MessageCircle], grade: ['서술형 채점', ClipboardCheck], test: ['연결 확인', PlugZap] };
const materials = { cards: '암기카드', pdf: 'PDF 자료', link: '링크 자료', passage: '지문 모음', assignment: '과제', notice: '공지' };
const statuses = { ok: '성공', off_topic: '공부와 무관', limited: '길이 제한', refused: '답하지 않음', error: '오류', stopped: '중단' };

const timeFormat = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' });
const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('ko-KR');
const seconds = ms => ms >= 60_000 ? `${Math.floor(ms / 60_000)}분 ${Math.round((ms % 60_000) / 1000)}초` : `${(ms / 1000).toFixed(1)}초`;

function query(filters, before) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value.trim()) params.set(key, value.trim());
  if (before) params.set('before', before);
  const text = params.toString();
  return text ? `?${text}` : '';
}

// Every request QuestionBank sent to the AI, for the administrator: how much it was used and
// how many tokens it took, then each question, essay grade and connection test with its answer.
export default function AiLogPanel({ api }) {
  const id = useId();
  const [filters, setFilters] = useState({ kind: '', status: '', q: '' });
  const [state, setState] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const asked = useRef(0);
  const results = useRef(null);
  const scrollToPage = useRef(false);

  const load = useCallback(async (cursors = [null], navigating = false) => {
    const ask = ++asked.current;
    if (navigating) setLoadingPage(true);
    try {
      const result = await api(`/api/admin/ai/log${query(filters, cursors.at(-1))}`);
      if (ask !== asked.current) return;
      if (result.summary) setSummary(result.summary);
      scrollToPage.current = navigating;
      setState({ entries: result.entries, next: result.next, cursors });
    } catch (error) {
      if (ask === asked.current) {
        const message = error.message || 'AI 사용 기록을 불러오지 못했습니다.';
        setState(current => navigating ? { ...current, pageError: message } : { error: message });
      }
    } finally {
      if (ask === asked.current) setLoadingPage(false);
    }
  }, [api, filters]);

  // A search waits for a pause in typing. Ignore timers left over from a previous filter.
  useEffect(() => {
    const current = asked.current;
    const timer = setTimeout(() => {
      if (current === asked.current) load();
    }, filters.q ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, filters.q]);

  useEffect(() => {
    if (!scrollToPage.current) return;
    scrollToPage.current = false;
    const page = results.current;
    if (page?.getBoundingClientRect().top < 0) page.scrollIntoView({ block: 'start' });
  }, [state]);

  const set = key => event => {
    const value = event.target.value;
    asked.current += 1;
    scrollToPage.current = false;
    setLoadingPage(false);
    setState(null);
    setFilters(current => ({ ...current, [key]: value }));
  };
  const filtered = Boolean(filters.kind || filters.status || filters.q.trim());
  const pageNumber = state?.cursors?.length ?? 1;

  return <section className="qb-panel qb-people-panel qb-ai-log-panel" aria-labelledby={`${id}-title`}>
    <header>
      <h2 id={`${id}-title`}><History size={19} aria-hidden="true" /> AI 사용 기록</h2>
      <a className="qb-button small" href={`/api/admin/ai/log.csv${query(filters)}`} download>
        <Download size={15} aria-hidden="true" /> CSV로 받기
      </a>
    </header>
    <p className="qb-hint">AI 도우미 질문, 서술형 AI 채점, 연결 확인이 모두 기록돼요. 누가 어떤 문항을 물었는지, AI가 무엇이라 답했는지, 토큰을 얼마나 썼는지 볼 수 있어요. 기록은 {summary?.keepDays ?? 90}일 동안 보관해요.</p>

    {summary && <Summary summary={summary} />}

    <div className="qb-ai-log-filters" role="group" aria-label="기록 거르기">
      <label><span>종류</span>
        <select value={filters.kind} onChange={set('kind')}>
          <option value="">전체</option>
          {Object.entries(kinds).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label><span>결과</span>
        <select value={filters.status} onChange={set('status')}>
          <option value="">전체</option>
          {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="qb-ai-log-search"><span>검색</span>
        <Search size={15} aria-hidden="true" />
        <input type="search" value={filters.q} onChange={set('q')} placeholder="이름, 아이디, 클래스, 시험·자료, 질문" maxLength={100} />
      </label>
    </div>

    {!state ? <p className="qb-hint" role="status">불러오는 중…</p>
      : state.error ? <div className="qb-load-error" role="alert"><p>{state.error}</p><button className="qb-button small" onClick={() => load()}>다시 시도</button></div>
        : <div className="qb-ai-log-results" ref={results}>
          {state.entries.length ? <ul className="qb-ai-log-list" aria-busy={loadingPage}>
            {state.entries.map(entry => <LogEntry key={entry.id} entry={entry} api={api} />)}
          </ul> : <p className="qb-ai-warnings-empty">{pageNumber > 1 ? '이 페이지에는 기록이 없어요.' : filtered ? '조건에 맞는 기록이 없어요.' : '아직 기록이 없어요. AI 도우미에게 질문하거나 AI가 채점하면 여기에 쌓여요.'}</p>}
          {state.pageError && <p className="qb-ai-log-error" role="alert">{state.pageError}</p>}
          {(pageNumber > 1 || state.next) && <nav className="qb-ai-log-pages" aria-label="AI 사용 기록 페이지">
            <button type="button" className="qb-button small" aria-label="이전 페이지" disabled={loadingPage || pageNumber === 1} onClick={() => load(state.cursors.slice(0, -1), true)}>
              <ChevronLeft size={15} aria-hidden="true" /> 이전
            </button>
            <span role="status">{loadingPage ? '불러오는 중…' : `${pageNumber}페이지`}</span>
            <button type="button" className="qb-button small" aria-label="다음 페이지" disabled={loadingPage || !state.next} onClick={() => load([...state.cursors, state.next], true)}>
              다음 <ChevronRight size={15} aria-hidden="true" />
            </button>
          </nav>}
        </div>}
  </section>;
}

function Summary({ summary }) {
  const { today, week, month } = summary;
  const tiles = [
    ['오늘 질문', compact.format(today.chat), `7일 ${whole.format(week.chat)}건`],
    ['오늘 채점', compact.format(today.grade), `7일 ${whole.format(week.grade)}건`],
    ['7일 경고·오류', `${whole.format(week.offTopic)} · ${whole.format(week.errors)}`, '공부와 무관 · 오류'],
    ['7일 토큰', compact.format(week.inputTokens + week.outputTokens), `입력 ${compact.format(week.inputTokens)} · 출력 ${compact.format(week.outputTokens)}`],
  ];
  return <>
    <dl className="qb-ai-log-tiles">
      {tiles.map(([label, value, note]) => <div key={label}><dt>{label}</dt><dd>{value}</dd><dd className="qb-ai-log-note">{note}</dd></div>)}
    </dl>
    {summary.models.length > 0 && <div className="qb-ai-log-models">
      <table>
        <caption>최근 30일 모델별 사용량 · 토큰 합계 {whole.format(month.inputTokens + month.outputTokens)}</caption>
        <thead><tr><th scope="col">모델</th><th scope="col">요청</th><th scope="col">입력 토큰</th><th scope="col">출력 토큰</th></tr></thead>
        <tbody>
          {summary.models.map(row => <tr key={`${row.providerLabel}/${row.model}`}>
            <th scope="row"><span>{row.model}</span><small>{row.providerLabel}</small></th>
            <td>{whole.format(row.requests)}</td><td>{whole.format(row.inputTokens)}</td><td>{whole.format(row.outputTokens)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </>;
}

function LogEntry({ entry, api }) {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(null);
  const [error, setError] = useState('');
  const detailId = useId();
  const [kindLabel, KindIcon] = kinds[entry.kind] ?? [entry.kind, History];

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !full) {
      setError('');
      try { setFull((await api(`/api/admin/ai/log/${entry.id}`)).entry); } catch (failure) { setError(failure.message || '기록을 불러오지 못했습니다.'); }
    }
  }

  const who = entry.user ? `${entry.user.name} (${entry.user.username})` : entry.kind === 'grade' ? '자동 채점' : '삭제된 사용자';
  const where = [entry.className, entry.materialType ? `${materials[entry.materialType] ?? '자료'} '${entry.examTitle}'` : entry.examTitle,
    entry.questionNumber && `${entry.questionNumber}번`].filter(Boolean).join(' · ');
  const tokens = entry.inputTokens != null || entry.outputTokens != null
    ? `토큰 ${entry.inputTokens != null ? whole.format(entry.inputTokens) : '?'} → ${entry.outputTokens != null ? whole.format(entry.outputTokens) : '?'}` : '';
  const shown = full ?? entry;
  const [askLabel, answerLabel] = entry.kind === 'grade' ? ['학생 답안', '채점 결과'] : ['질문', 'AI 답'];

  return <li className={`qb-ai-log-entry qb-ai-log-is-${entry.status}`}>
    <button type="button" className="qb-ai-log-row" aria-expanded={open} aria-controls={detailId} onClick={toggle}>
      <span className="qb-ai-log-line">
        <span className="qb-ai-log-kind"><KindIcon size={14} aria-hidden="true" />{kindLabel}</span>
        <span className={`qb-ai-log-status qb-ai-log-status-${entry.status}`}>{statuses[entry.status] ?? entry.status}</span>
        <time dateTime={entry.at}>{timeFormat.format(new Date(entry.at))}</time>
        <ChevronDown size={16} className="qb-ai-log-chevron" aria-hidden="true" />
      </span>
      <span className="qb-ai-log-who">
        <b>{who}</b>
        {entry.student && <span> · 학생 {entry.student.name}</span>}
        {where && <span className="qb-ai-log-where"> · {where}</span>}
      </span>
      {entry.prompt && <q className="qb-ai-log-prompt">{entry.prompt}</q>}
      <small className="qb-ai-log-meta">
        {[entry.model && `${entry.providerLabel} · ${entry.model}`, tokens, entry.durationMs ? seconds(entry.durationMs) : ''].filter(Boolean).join(' · ')}
      </small>
    </button>
    {open && <div id={detailId} className="qb-ai-log-detail">
      {error ? <p className="qb-ai-log-error" role="alert">{error}</p> : !full && <p className="qb-hint" role="status">불러오는 중…</p>}
      {shown.error && <p className="qb-ai-log-error"><b>오류</b> {shown.error}</p>}
      {full && <>
        {full.prompt && <section><h4>{askLabel}</h4><p>{full.prompt}</p></section>}
        <section><h4>{answerLabel}</h4>{full.reply ? <p>{full.reply}</p> : <p className="qb-hint">{entry.status === 'off_topic' ? '공부와 관계없는 질문이라 답하지 않고 경고했어요.' : '답이 없어요.'}</p>}</section>
      </>}
    </div>}
  </li>;
}
