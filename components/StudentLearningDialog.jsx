'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, ClipboardCheck, ClipboardList, Layers3, ListChecks, Radio, X } from 'lucide-react';
import MotionSkeleton from './MotionSkeleton.jsx';
import { routePath } from '../lib/routes.js';
import './student-learning.css';

const recordKinds = {
  exams: { label: '시험', Icon: ClipboardList },
  cards: { label: '암기카드', Icon: Layers3 },
  quizzes: { label: '카드 학습 결과', Icon: ListChecks },
  assignments: { label: '과제', Icon: ClipboardCheck },
  live: { label: '라이브 퀴즈', Icon: Radio },
};
const resultLabels = {
  active: ['응시 중', ''],
  expired: ['시간 만료', 'qb-status-pending'],
  submitted: ['채점 대기', 'qb-status-pending'],
  graded: ['채점 완료', 'qb-status-active'],
  in_progress: ['진행 중', ''],
  ended: ['종료', 'qb-status-active'],
};
const modeLabels = {
  flip: '암기', review: '복습', multiple: '리콜', write: '스펠', spell: '철자 배열',
  listen: '듣고 쓰기', match: '매칭 게임', test: '테스트', 'timed-test': '시간 제한 테스트',
};
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul',
});
const numberFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
const count = value => numberFormat.format(value);
const fraction = (value, total) => `${count(value)} / ${count(total)}`;

function RecordStatus({ status }) {
  const [label, tone] = resultLabels[status] ?? [];
  return label && <span className={`qb-status ${tone}`}>{label}</span>;
}

function RecordResult({ record }) {
  const { kind } = record;
  if (kind === 'exams' || kind === 'assignments') {
    const expired = kind === 'exams' && record.status === 'active' && record.expiresAt
      && new Date(record.expiresAt).getTime() <= Date.now();
    return <>
      <RecordStatus status={expired ? 'expired' : record.status} />
      {record.score != null && <strong>{record.maxScore != null ? fraction(record.score, record.maxScore) : count(record.score)}점</strong>}
    </>;
  }
  if (kind === 'cards') {
    return <>
      <strong>{fraction(record.reviewedCards, record.totalCards)}장 학습</strong>
      <small>암기 {count(record.memorize)}장 · 리콜 {count(record.recall)}장 · 스펠 {count(record.spell)}장</small>
    </>;
  }
  if (kind === 'quizzes') {
    const duration = record.durationMs != null ? record.durationMs / 1000 : record.durationSeconds;
    return <>
      <strong>{fraction(record.correct, record.total)} 정답</strong>
      {duration != null && <small>소요 {count(duration)}초</small>}
    </>;
  }
  return <>
    <RecordStatus status={record.status} />
    <strong>{count(record.score)}점</strong>
    <small>{fraction(record.correct, record.answered)} 정답 · {fraction(record.answered, record.total)} 응답</small>
  </>;
}

function LearningRecord({ record }) {
  const { label, Icon } = recordKinds[record.kind];
  const reviewPath = record.kind === 'exams' && record.status !== 'active'
    ? routePath({ class: record.classId, exam: record.examId, attempt: record.id })
    : null;
  const mode = record.kind === 'quizzes' ? modeLabels[record.mode] : null;
  return (
    <li className="qb-learning-row">
      <span className="qb-learning-kind-icon"><Icon size={18} aria-hidden="true" /></span>
      <div className="qb-learning-item">
        <small>{label}{mode ? ` · ${mode}` : ''}</small>
        <strong>{record.title}</strong>
        <small>{record.className}</small>
      </div>
      <div className="qb-learning-result"><RecordResult record={record} /></div>
      <div className="qb-learning-when">
        <time dateTime={record.occurredAt}>{dateFormat.format(new Date(record.occurredAt))}</time>
        {reviewPath && <a className="qb-link" href={reviewPath} target="_blank" rel="noopener" aria-label={`${record.title} 답안 보기 (새 탭)`}>
          답안 보기 <ArrowUpRight size={13} aria-hidden="true" />
        </a>}
      </div>
    </li>
  );
}

export default function StudentLearningDialog({ student, api, onClose }) {
  const dialog = useRef(null);
  const results = useRef(null);
  const titleId = useId();
  const [kind, setKind] = useState('all');
  const [classId, setClassId] = useState('');
  const [classes, setClasses] = useState([]);
  const [page, setPage] = useState(1);
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);
  const params = new URLSearchParams({ kind, page, limit: 10 });
  if (classId) params.set('classId', classId);
  const path = `/api/admin/users/${student.id}/learning?${params}`;

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => {
    const request = new AbortController();
    api(path, { signal: request.signal }).then(result => {
      if (request.signal.aborted) return;
      if (result.classes) setClasses(result.classes);
      setResponse({ path, retry, data: result });
    }).catch(failure => {
      if (!request.signal.aborted) setResponse({ path, retry, error: failure.message || '학습 기록을 불러오지 못했습니다.' });
    });
    return () => request.abort();
  }, [api, path, retry]);

  function loadPage(nextPage) {
    setPage(nextPage);
    results.current.scrollTop = 0;
  }

  const filtered = kind !== 'all' || classId !== '';
  const current = response?.path === path && response.retry === retry ? response : null;
  const { data, error } = current ?? {};
  const loading = !current;
  return (
    <dialog className="qb-panel qb-learning-dialog" ref={dialog} aria-labelledby={titleId} onClose={onClose}>
      <header className="qb-learning-head">
        <div>
          <h2 id={titleId}>학생 학습 기록</h2>
          <p><strong>{student.name}</strong> <span>· {student.username}</span></p>
        </div>
        <button type="button" className="qb-icon-button" aria-label="학습 기록 닫기" autoFocus onClick={() => dialog.current.close()}><X size={20} /></button>
      </header>
      <div className="qb-learning-filters">
        <label className="qb-filter">클래스<select value={classId} onChange={event => {
          setClassId(event.target.value);
          setResponse(null);
          loadPage(1);
        }}>
          <option value="">모든 클래스</option>
          {classes.map(classroom => <option key={classroom.id} value={classroom.id}>{classroom.name}</option>)}
        </select></label>
        <label className="qb-filter">기록 종류<select value={kind} onChange={event => {
          setKind(event.target.value);
          setResponse(null);
          loadPage(1);
        }}>
          <option value="all">전체 기록</option>
          {Object.entries(recordKinds).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      <div className="qb-learning-results" ref={results}>
        {loading ? <MotionSkeleton label="학습 기록을 불러오는 중입니다." rows={2} />
          : error ? <div className="qb-load-error" role="alert"><p>{error}</p>
            <button type="button" className="qb-button small" onClick={() => setRetry(value => value + 1)}>다시 시도</button>
          </div>
            : data.items.length ? <ul className="qb-learning-list" aria-label="학습 기록">
              {data.items.map(record => <LearningRecord key={`${record.kind}/${record.materialId ?? record.classId}/${record.id}`} record={record} />)}
            </ul>
              : <p className="qb-learning-empty" role="status">{filtered ? '선택한 조건에 맞는 기록이 없습니다.' : '아직 저장된 학습 기록이 없습니다.'}</p>}
      </div>
      {(page > 1 || data?.hasMore || (loading && response?.data?.page > 1)) && <nav className="qb-learning-pages" aria-label="학습 기록 페이지">
        <button type="button" className="qb-button small" aria-label="이전 페이지" disabled={loading || page === 1} onClick={() => loadPage(page - 1)}>
          <ChevronLeft size={15} aria-hidden="true" /> 이전
        </button>
        <span role="status">{page}페이지</span>
        <button type="button" className="qb-button small" aria-label="다음 페이지" disabled={!data?.hasMore} onClick={() => loadPage(page + 1)}>
          다음 <ChevronRight size={15} aria-hidden="true" />
        </button>
      </nav>}
    </dialog>
  );
}
