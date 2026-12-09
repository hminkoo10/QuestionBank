'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowLeft, ArrowRight, BellDot, BookOpen, Check, ChevronRight, CircleAlert, ClipboardList,
  Compass, Keyboard, Layers3, LogOut, Megaphone, Plus, Radio, Search, Settings,
  ShieldCheck, SquareStack, Users, Workflow, X,
} from 'lucide-react';
import MotionSkeleton from './MotionSkeleton.jsx';
import MotionSetting from './MotionSetting.jsx';
import InstallApp from './InstallApp.jsx';
import { VisibilityCaption, VisibilityField } from './classVisibility.jsx';
import { ClassIcon, ClassThemeFields, themeStyle } from './ClassTheme.jsx';
import { mayLeaveWorkspace } from './workspaceNavigation.js';
import { openLiveOn } from './liveIntent.js';
import { NoticeBoard } from './SiteNotices.jsx';
import { readRoute, RouteProvider, settleHistory, useHistoryNavigation, useStartingRoute, writeRoute } from './urlState.js';
import { homeRoute } from '../lib/routes.js';

const loadingWorkspace = () => <MotionSkeleton label="화면을 불러오는 중입니다." rows={2} />;
const ExamWorkspace = dynamic(() => import('./ExamWorkspace.jsx'), { loading: loadingWorkspace });
const MaterialsWorkspace = dynamic(() => import('./MaterialsWorkspace.jsx'), { loading: loadingWorkspace });
const McpWorkspace = dynamic(() => import('./MaterialsWorkspace.jsx').then(module => module.McpWorkspace), { loading: loadingWorkspace });
const AccountPanel = dynamic(() => import('./PeopleWorkspace.jsx').then(module => module.AccountPanel), { loading: loadingWorkspace });
const AiSettingsPanel = dynamic(() => import('./AiSettingsPanel.jsx'), { loading: loadingWorkspace });
const AiLogPanel = dynamic(() => import('./AiLogPanel.jsx'), { loading: loadingWorkspace });
const NoticePanel = dynamic(() => import('./SiteNotices.jsx').then(module => module.NoticePanel), { loading: loadingWorkspace });
const ClassPeople = dynamic(() => import('./PeopleWorkspace.jsx').then(module => module.ClassPeople), { loading: loadingWorkspace });
const ClassSettings = dynamic(() => import('./PeopleWorkspace.jsx').then(module => module.ClassSettings), { loading: loadingWorkspace });

const roleNames = { admin: '관리자', teacher: '선생님', student: '학생', owner: '클래스 소유자' };
const initialSignup = { username: '', password: '', name: '' };

async function api(path, { method = 'GET', body, signal } = {}) {
  const formData = body instanceof FormData;
  const res = await fetch(path, {
    method, signal,
    credentials: 'same-origin',
    headers: body !== undefined && !formData ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined || formData ? body : JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const result = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(result?.error || '요청을 처리하지 못했습니다.');
    error.status = res.status;
    throw error;
  }
  return result;
}

function Wordmark({ onClick }) {
  const mark = <><span className="qb-logo"><BookOpen size={19} strokeWidth={2.3} /></span><span>문제은행</span></>;
  return onClick ? <button className="qb-wordmark" onClick={onClick}>{mark}</button> : <div className="qb-wordmark">{mark}</div>;
}

function PreviewSheet() {
  return (
    <div className="qb-preview-stage" aria-hidden="true">
      <article className="qb-sample-sheet">
        <div className="qb-sheet-top"><span>모의고사</span><span>수학</span></div>
        <strong>수학 영역</strong>
        <div className="qb-sheet-rule" />
        <p><b>1.</b> 함수 f(x) = x² + 2x에 대하여 f(3)의 값은?</p>
        <div className="qb-sheet-choices"><span>① 9</span><span>② 11</span><span>③ 13</span><span>④ 15</span><span>⑤ 17</span></div>
        <p><b>2.</b> 다음 식을 만족하는 x의 값을 구하시오.</p>
        <div className="qb-sheet-expression">3(x − 2) = 12</div>
      </article>
      <article className="qb-sample-card">
        <div><Layers3 size={14} /> 암기카드</div><strong>photosynthesis</strong><p>광합성</p>
      </article>
    </div>
  );
}

function Entry({ onLogin, onInvited, invite, invitePreview, approval }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState(initialSignup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Someone arriving through a working invite link most likely needs an account.
  const invitedTo = invitePreview?.className ? invitePreview : null;
  const viaInvite = Boolean(invite && invitedTo);
  const prompted = useRef(false);
  useEffect(() => {
    if (!invitedTo || prompted.current) return;
    prompted.current = true;
    setMode(current => current === 'login' ? 'signup' : current);
  }, [invitedTo]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'signup' && viaInvite) {
        const { user, class: classroom } = await api('/api/auth/signup', { method: 'POST', body: { ...form, invite } });
        onInvited(user, classroom);
      } else if (mode === 'signup') {
        const { user } = await api('/api/auth/signup', { method: 'POST', body: form });
        if (user.status === 'active') return onLogin(user);
        setForm(initialSignup);
        setMode('sent');
      } else {
        const { user } = await api('/api/auth/login', { method: 'POST', body: { username: form.username, password: form.password } });
        onLogin(user);
      }
    } catch (failure) {
      setError(failure.message || (mode === 'login' ? '로그인하지 못했습니다.' : approval ? '가입 신청을 보내지 못했습니다.' : '가입하지 못했습니다.'));
    } finally {
      setBusy(false);
    }
  }

  function switchMode(next) {
    setMode(next);
    setForm(initialSignup);
    setError('');
  }

  function field(key) {
    return {
      value: form[key],
      onChange: (event) => {
        setForm(prev => ({ ...prev, [key]: event.target.value }));
        if (error) setError('');
      },
      ...(error && (key === 'username' || key === 'password') ? { 'aria-invalid': true, 'aria-describedby': 'qb-auth-error' } : {}),
    };
  }

  return (
    <main className="qb-entry">
      <section className="qb-entry-visual" data-enter>
        <Wordmark />
        <div className="qb-entry-story">
          <h1>시험지와 암기카드가<br />있는 클래스 학습실</h1>
          <p>선생님은 문제와 카드를 배포하고 학생은<br className="qb-wide-only" /> 자기 클래스에서 풀고 복습합니다.</p>
          <PreviewSheet />
        </div>
      </section>
      <div className="qb-entry-form">
        <div className="qb-auth-box"><div key={mode} data-mode={mode}>
          {mode === 'sent' ? (
            <>
              <span className="qb-auth-icon"><Check /></span>
              <h2>가입 신청을 보냈습니다</h2>
              <p>관리자가 신청을 승인하면 로그인할 수 있습니다.</p>
              <button className="qb-button primary" onClick={() => switchMode('login')}>로그인 화면 <ArrowRight size={16} /></button>
            </>
          ) : (
            <>
              <h2>{mode === 'login' ? '로그인' : viaInvite ? '가입하고 참여하기' : approval ? '가입 신청' : '가입하기'}</h2>
              {invitedTo && <p className="qb-invite-banner"><Users size={16} aria-hidden="true" /><span><b>{invitedTo.className}</b> 클래스에 {roleNames[invitedTo.role]}(으)로 초대되었습니다.</span></p>}
              {invite && invitePreview?.error && <p className="qb-inline-note">{invitePreview.error}</p>}
              {mode === 'signup' && <p>{viaInvite ? '가입하면 바로 로그인되어 클래스에 들어갑니다. 계정이 있으면 로그인해 주세요.' : `${approval ? '관리자가 승인한 뒤 로그인할 수 있습니다.' : '가입하면 바로 로그인됩니다.'} 클래스를 만들면 그 클래스의 선생님이 되고, 초대받아 들어간 클래스에서는 학생이 됩니다.`}</p>}
              {mode === 'login' && invitedTo && <p>로그인하면 초대를 수락할 수 있습니다.</p>}
              <form className="qb-form" onSubmit={submit}>
                {mode === 'signup' && <label>실명<input {...field('name')} required maxLength={80} autoComplete="name" /></label>}
                <label>아이디<input {...field('username')} required autoComplete="username" maxLength={32} spellCheck={false} autoCapitalize="none" /></label>
                <label>비밀번호<input {...field('password')} required type="password" minLength={8} maxLength={128} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
                {error && <p className="qb-auth-error" id="qb-auth-error" role="alert"><CircleAlert size={16} aria-hidden="true" />{error}</p>}
                <button className="qb-button primary" type="submit" disabled={busy}>{busy ? '처리 중…' : mode === 'login' ? '로그인' : viaInvite ? '가입하고 참여하기' : approval ? '가입 신청 보내기' : '가입하기'} <ArrowRight size={16} /></button>
              </form>
              <div className="qb-auth-switch">
                <span>{mode === 'login' ? '계정이 없나요?' : '이미 계정이 있나요?'}</span>
                <button className="qb-link" onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? (viaInvite ? '가입하고 참여하기' : approval ? '가입 신청' : '가입하기') : '로그인'}</button>
              </div>
            </>
          )}
        </div></div>
      </div>
    </main>
  );
}

function PasswordForm({ user, onChange, notify, onLogout }) {
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (body.newPassword !== body.confirmPassword) {
      notify('새 비밀번호를 다시 확인해 주세요.', 'error');
      return;
    }
    setBusy(true);
    try {
      const { user: updated } = await api('/api/auth/password', { method: 'POST', body });
      onChange(updated);
      notify('비밀번호를 변경했습니다.');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="qb-panel qb-password">
      <h2>{user.mustChangePassword ? '임시 비밀번호 변경' : '비밀번호 변경'}</h2>
      {user.mustChangePassword && <p>계속하려면 새 비밀번호를 설정해 주세요.</p>}
      <form className="qb-form" onSubmit={submit}>
        <label>현재 비밀번호<input required type="password" name="currentPassword" autoComplete="current-password" /></label>
        <label>새 비밀번호<input required type="password" minLength="8" maxLength="128" name="newPassword" autoComplete="new-password" /></label>
        <label>새 비밀번호 확인<input required type="password" minLength="8" maxLength="128" name="confirmPassword" autoComplete="new-password" /></label>
        <button className="qb-button primary" disabled={busy}>비밀번호 변경</button>
      </form>
      {user.mustChangePassword && <button className="qb-link" onClick={onLogout}>로그아웃</button>}
    </section>
  );
}

function todoItems(todo) {
  if (!todo) return [];
  return [
    todo.news && `새 자료 ${todo.news}`,
    todo.exams && `응시할 시험 ${todo.exams}`,
    todo.assignments && `제출할 과제 ${todo.assignments}`,
    todo.toGrade && `채점 대기 ${todo.toGrade}`,
    todo.requests && `가입 요청 ${todo.requests}`,
  ].filter(Boolean);
}

function ClassCard({ classroom, onOpen, onJoin, index = 0 }) {
  const member = classroom.role || classroom.canManage;
  const todos = todoItems(classroom.todo);
  return (
    <article className="qb-class-card" style={{ '--i': Math.min(index, 12), ...themeStyle(classroom) }}>
      <div className="qb-class-top">
        <span className="qb-class-icon"><ClassIcon classroom={classroom} /></span>
        <span className="qb-class-caption"><VisibilityCaption value={classroom.visibility} /></span>
      </div>
      <h3>{classroom.name}</h3>
      {classroom.description && <p>{classroom.description}</p>}
      {todos.length > 0 && <ul className="qb-class-todos" aria-label="할 일">{todos.map(text => <li key={text} className={text.startsWith('새 자료') ? 'qb-todo-news' : undefined}>{text}</li>)}</ul>}
      <div className="qb-class-bottom">
        {member ? (
          <><span>{roleNames[classroom.role] || '관리자'}</span><button onClick={() => onOpen(classroom)} className="qb-link qb-class-card-action" aria-label={`${classroom.name} 열기`}>클래스 열기 <ArrowRight size={15} /></button></>
        ) : classroom.visibility === 'open' ? (
          <button onClick={() => onJoin(classroom)} className="qb-link qb-class-card-action" aria-label={`${classroom.name} 참여하기`}>참여하기 <ArrowRight size={15} /></button>
        ) : classroom.requestStatus === 'pending' ? (
          <span>가입 승인 대기 중</span>
        ) : (
          <button onClick={() => onJoin(classroom)} className="qb-link qb-class-card-action" aria-label={`${classroom.name} 가입 신청`}>가입 신청 <ArrowRight size={15} /></button>
        )}
      </div>
    </article>
  );
}

// The last place in 내 클래스: a card that leads to 클래스 찾기, to join another class.
function AddClassCard({ onFind, index = 0 }) {
  return (
    <button type="button" className="qb-class-card qb-class-add" style={{ '--i': Math.min(index, 12) }} onClick={onFind}>
      <span className="qb-class-add-icon" aria-hidden="true"><Plus size={24} /></span>
      <strong>클래스 추가하기</strong>
      <span>클래스 찾기에서 공개 클래스에 참여하거나 가입을 신청해요</span>
    </button>
  );
}

function InviteSection({ invite, invitePreview, invitations, accept, dismiss }) {
  if (!invite && !invitations.length) return null;
  return (
    <div className="qb-invites qb-panel">
      <h2>클래스 초대</h2>
      {invite && (invitePreview?.error
        ? <div className="qb-inline-row"><span>{invitePreview.error}</span><button className="qb-button" onClick={dismiss}>닫기</button></div>
        : <div className="qb-inline-row"><span>{invitePreview?.className ? <><b>{invitePreview.className}</b> · {roleNames[invitePreview.role]}(으)로 초대</> : '초대 링크로 클래스에 참여할 수 있습니다.'}</span><button className="qb-button primary" onClick={() => accept('/api/classes/accept-invite', { token: invite })}>참여하기</button></div>)}
      {invitations.map(entry => <div className="qb-inline-row" key={entry.id}><span>{entry.className} · {roleNames[entry.role]}</span><button className="qb-button" onClick={() => accept(`/api/auth/invitations/${entry.id}`)}>초대 수락</button></div>)}
    </div>
  );
}

// Live quizzes open now in the person's classes, asked again every few seconds while 내 클래스 shows.
function useLiveRooms(enabled) {
  const [rooms, setRooms] = useState([]);
  useEffect(() => {
    if (!enabled) {
      setRooms([]);
      return;
    }
    const controller = new AbortController();
    let timer;
    async function load() {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') {
        try {
          const data = await api('/api/live-rooms', { signal: controller.signal });
          if (!controller.signal.aborted) setRooms(data.rooms);
        } catch {
          // The spotlight is a nicety: a failed check leaves it as it was until the next one.
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(load, 10_000);
    }
    function shown() {
      if (document.visibilityState === 'visible') load();
    }
    load();
    document.addEventListener('visibilitychange', shown);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [enabled]);
  return rooms;
}

const spotlightDismissKey = 'qb-live-dismissed';

function readDismissed() {
  try {
    return JSON.parse(window.sessionStorage.getItem(spotlightDismissKey) ?? '[]');
  } catch {
    return [];
  }
}

function spotlightText(room) {
  if (room.hostedByMe) return { title: '진행 중인 라이브 퀴즈가 있어요', action: '진행 화면 열기' };
  if (room.joined) return room.phase === 'lobby'
    ? { title: '참가했어요. 곧 퀴즈가 시작돼요', action: '대기실로 가기' }
    : { title: '라이브 퀴즈가 진행 중이에요', action: '다시 들어가기' };
  return { title: '라이브 퀴즈가 열렸어요!', action: '지금 참가하기' };
}

// 내 클래스's spotlight: an open live quiz in one of the person's classes, one press from joining.
function LiveSpotlight({ rooms, classes, onOpen }) {
  const [dismissed, setDismissed] = useState([]);
  useEffect(() => setDismissed(readDismissed()), []);
  const shown = rooms.filter(room => !dismissed.includes(room.id));
  if (!shown.length) return null;

  function dismiss(room) {
    const next = [...dismissed, room.id].slice(-20);
    setDismissed(next);
    try {
      window.sessionStorage.setItem(spotlightDismissKey, JSON.stringify(next));
    } catch {
      // Not kept: it shows again on the next visit.
    }
  }

  return <div className="qb-live-spotlights">
    {shown.slice(0, 3).map((room, index) => {
      const classroom = classes.find(item => item.id === room.classId);
      const { title, action } = spotlightText(room);
      const people = room.participants ? ` · ${room.participants}명 참가 중` : '';
      return <section key={room.id} className="qb-live-spotlight" data-phase={room.phase} style={{ '--i': index, ...(classroom ? themeStyle(classroom) : {}) }}
        aria-labelledby={`qb-live-spotlight-${room.id}`}>
        <span className="qb-live-spotlight-beam" aria-hidden="true" />
        <span className="qb-live-spotlight-icon" aria-hidden="true"><Radio size={26} strokeWidth={2} /></span>
        <div className="qb-live-spotlight-text">
          <span className="qb-live-spotlight-kicker"><span className="qb-live-spotlight-dot" aria-hidden="true" />LIVE · {room.className}</span>
          <h2 id={`qb-live-spotlight-${room.id}`}>{title}</h2>
          <p>{room.materialTitle}{room.hostName && !room.hostedByMe ? ` · ${room.hostName} 선생님` : ''}{people}</p>
        </div>
        <button type="button" className="qb-button primary qb-live-spotlight-go" onClick={() => onOpen(room, classroom)}>{action} <ArrowRight size={17} /></button>
        <button type="button" className="qb-live-spotlight-close" aria-label="이 알림 닫기" title="닫기" onClick={() => dismiss(room)}><X size={17} /></button>
      </section>;
    })}
  </div>;
}

function useClassrooms(user, search, revision, notify) {
  const userId = user && !user.mustChangePassword ? user.id : null;
  const [listing, setListing] = useState(null);
  const [received, setReceived] = useState(null);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    api(`/api/classes?search=${encodeURIComponent(search)}`, { signal: controller.signal })
      .then(({ classes }) => setListing({ userId, classes }))
      .catch(error => {
        if (error.name !== 'AbortError') {
          setListing({ userId, classes: [] });
          notify(error.message, 'error');
        }
      });
    return () => controller.abort();
  }, [userId, search, revision, notify]);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    api('/api/auth/invitations', { signal: controller.signal })
      .then(({ invites }) => setReceived({ userId, invites }))
      .catch(error => {
        if (error.name !== 'AbortError') notify(error.message, 'error');
      });
    return () => controller.abort();
  }, [userId, revision, notify]);

  const loaded = listing?.userId === userId;
  return {
    classes: loaded ? listing.classes : [],
    invitations: received?.userId === userId ? received.invites : [],
    loading: !loaded,
  };
}

const classTabs = [
  { id: 'exams', label: '시험', icon: ClipboardList },
  { id: 'materials', label: '학습 자료', icon: Layers3 },
  { id: 'people', label: '구성원', icon: Users },
  { id: 'settings', label: '클래스 설정', icon: Settings },
];

function ignoresShortcut(event) {
  return event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat ||
    Boolean(event.target.closest?.('input, textarea, select, [contenteditable], dialog, [role="dialog"]'));
}

function KeyboardHelp({ dialog, classroom, classSearch }) {
  return (
    <dialog ref={dialog} className="qb-keyboard-dialog" aria-labelledby="qb-keyboard-title" onClick={event => {
      // A click on the backdrop lands on the dialog element itself, outside its box.
      const box = event.currentTarget.getBoundingClientRect();
      const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
      if (event.target === event.currentTarget && outside) event.currentTarget.close();
    }}>
      <header><h2 id="qb-keyboard-title">키보드 단축키</h2><button className="qb-icon-button" type="button" aria-label="단축키 닫기" onClick={() => dialog.current.close()}><X size={19} /></button></header>
      <dl>
        <div><dt>단축키 보기</dt><dd><kbd>?</kbd></dd></div>
        {classroom ? <>
          <div><dt>클래스 메뉴 열기</dt><dd><kbd>Alt</kbd> + <kbd>1</kbd>–<kbd>{classroom.canAdminister ? 4 : classroom.canManage ? 3 : 2}</kbd></dd></div>
          <div><dt>메뉴에 초점이 있을 때 이동</dt><dd><kbd>←</kbd> <kbd>→</kbd></dd></div>
        </> : classSearch && <div><dt>클래스 검색창으로 이동</dt><dd><kbd>/</kbd></dd></div>}
        <div><dt>이 창 닫기</dt><dd><kbd>Esc</kbd></dd></div>
      </dl>
      <p className="qb-keyboard-note">암기카드 학습 중에는 <kbd>?</kbd>를 눌러 학습 단축키를 볼 수 있습니다.</p>
      <MotionSetting compact className="qb-keyboard-motion" />
    </dialog>
  );
}

const rejoinHints = {
  open: '언제든 다시 참여할 수 있습니다.',
  public: '다시 들어오려면 가입 신청 후 승인을 받아야 합니다.',
  private: '다시 들어오려면 초대를 받아야 합니다.',
};

// Asks before leaving a class, in the page rather than with the browser's confirm(): phone
// browsers and in-app browsers can block or skip that popup, and then the button did nothing.
function LeaveClassDialog({ classroom, busy, error, onLeave, onCancel }) {
  const dialog = useRef(null);
  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="qb-keyboard-dialog qb-confirm-dialog" aria-labelledby="qb-leave-title" aria-describedby="qb-leave-text"
      onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
      onClick={event => {
        // A tap on the backdrop lands on the dialog element itself, outside its box.
        const box = event.currentTarget.getBoundingClientRect();
        const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
        if (event.target === event.currentTarget && outside && !busy) onCancel();
      }}>
      <header><h2 id="qb-leave-title">클래스에서 나갈까요?</h2></header>
      <p id="qb-leave-text"><b>{classroom.name}</b> 클래스에서 나갑니다.{classroom.role === 'teacher' && ' 선생님 권한도 함께 없어집니다.'} {rejoinHints[classroom.visibility] ?? ''}</p>
      {error && <p className="qb-error" role="alert">{error}</p>}
      <div className="qb-actions">
        <button type="button" className="qb-button" onClick={onCancel} disabled={busy} autoFocus>취소</button>
        <button type="button" className="qb-button qb-danger-button" onClick={onLeave} disabled={busy}><LogOut size={15} /> {busy ? '나가는 중…' : '나가기'}</button>
      </div>
    </dialog>
  );
}

function ClassPage({ classroom, user, notify, updateClass, goBack, onLeave, onDelete }) {
  const start = useStartingRoute();
  const [selected, setSelected] = useState(start.tab);
  const [leaving, setLeaving] = useState(false);
  const [askingLeave, setAskingLeave] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  // The owner hands the class to another teacher first (구성원 → 소유권 넘기기).
  const canLeave = Boolean(classroom.role) && classroom.role !== 'owner';
  // 새 자료: materials posted since the member last looked; opening one from the notice opens
  // the materials tab on it (a new key, so it reads the address afresh).
  const [news, setNews] = useState(null);
  const [materialsKey, setMaterialsKey] = useState(0);
  // 클래스 공지: the board under the heading, and for the teachers an editor that opens above it.
  const noticePath = `/api/classes/${classroom.id}/notices`;
  const [managingNotices, setManagingNotices] = useState(false);
  const [noticeVersion, setNoticeVersion] = useState(0);
  const refreshNotices = useCallback(() => setNoticeVersion(value => value + 1), []);

  function askLeave() {
    if (!mayLeaveWorkspace()) return;
    setLeaveError('');
    setAskingLeave(true);
  }

  async function leave() {
    if (leaving) return;
    setLeaving(true);
    setLeaveError('');
    try {
      await api(`/api/classes/${classroom.id}/members/${user.id}`, { method: 'DELETE' });
      onLeave(classroom);
    } catch (error) {
      setLeaveError(error.message);
      setLeaving(false);
    }
  }
  const tabButtons = useRef(new Map());
  const tabList = useRef(null);
  const indicator = useRef(null);
  // Which way the newly chosen tab lies (1 right, -1 left): its content drifts in from that side.
  const [direction, setDirection] = useState(0);
  const visibleTabs = classTabs.filter(({ id }) => (
    id === 'people' ? classroom.canManage : id === 'settings' ? classroom.canAdminister : true
  ));
  const tab = visibleTabs.find(item => item.id === selected)?.id ?? visibleTabs[0].id;
  useHistoryNavigation(() => {
    setDirection(0);
    setSelected(readRoute().tab);
  });
  useLayoutEffect(() => {
    const list = tabList.current;
    const selected = tabButtons.current.get(tab);
    const line = indicator.current;
    if (!list || !selected || !line) return;

    function position() {
      // offsetLeft is measured within the tab rail, so horizontal scrolling
      // never changes the line's position relative to its button.
      line.style.setProperty('--tab-offset', `${selected.offsetLeft}px`);
      line.style.setProperty('--tab-size', `${selected.offsetWidth}px`);
      line.dataset.positioned = 'true';
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(list);
    for (const button of tabButtons.current.values()) observer.observe(button);
    return () => observer.disconnect();
  }, [tab]);

  // The old tab's content goes at once and the new one fades in on its own (motion.css),
  // so the two are never shown on top of each other.
  const chooseTab = useCallback(id => {
    if (id === tab) return true;
    if (!mayLeaveWorkspace()) return false;
    setDirection(classTabs.findIndex(item => item.id === id) > classTabs.findIndex(item => item.id === tab) ? 1 : -1);
    setSelected(id);
    writeRoute({ tab: id, exam: null, attempt: null, material: null });
    return true;
  }, [tab]);

  // Read again on leaving the materials tab, where opening a material marks it as read.
  const onMaterials = tab === 'materials';
  useEffect(() => {
    if (!classroom.role || onMaterials) return undefined;
    let live = true;
    api(`/api/classes/${classroom.id}/materials/news`).then(result => live && setNews(result)).catch(() => {});
    return () => { live = false; };
  }, [classroom.id, classroom.role, onMaterials]);

  function openNews(materialId) {
    if (!mayLeaveWorkspace()) return;
    setDirection(classTabs.findIndex(item => item.id === 'materials') > classTabs.findIndex(item => item.id === tab) ? 1 : -1);
    writeRoute({ tab: 'materials', exam: null, attempt: null, material: materialId });
    setSelected('materials');
    setMaterialsKey(value => value + 1);
  }

  async function readAllNews() {
    setNews({ count: 0, materials: [] });
    try {
      await api(`/api/classes/${classroom.id}/materials/news/read`, { method: 'POST' });
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  // Fetch the other tabs' code while the page is idle, so the first visit to a tab does not
  // wait on a download behind a loading skeleton.
  useEffect(() => {
    function load() {
      const modules = [import('./ExamWorkspace.jsx'), import('./MaterialsWorkspace.jsx')];
      if (classroom.canManage) modules.push(import('./PeopleWorkspace.jsx'));
      for (const pending of modules) pending.catch(() => {});
    }
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(load, 1500);
      return () => window.clearTimeout(timer);
    }
    const handle = window.requestIdleCallback(load, { timeout: 3000 });
    return () => window.cancelIdleCallback(handle);
  }, [classroom.canManage]);

  useEffect(() => {
    function shortcut(event) {
      if (ignoresShortcut(event) || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const ordinal = /^Digit[1-4]$/.test(event.code) ? Number(event.code.slice(-1)) : Number(event.key);
      const destination = visibleTabs[ordinal - 1];
      if (!destination) return;
      event.preventDefault();
      if (chooseTab(destination.id)) tabButtons.current.get(destination.id)?.focus({ preventScroll: true });
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [visibleTabs, chooseTab]);

  function navigateTabs(event) {
    const index = visibleTabs.findIndex(item => item.id === tab);
    const next = {
      ArrowRight: (index + 1) % visibleTabs.length,
      ArrowLeft: (index - 1 + visibleTabs.length) % visibleTabs.length,
      Home: 0,
      End: visibleTabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const id = visibleTabs[next].id;
    if (chooseTab(id)) tabButtons.current.get(id)?.focus();
  }

  return (
    <>
      <div className="qb-breadcrumb"><button className="qb-link" onClick={goBack}><ArrowLeft size={14} /> 내 클래스</button><ChevronRight size={14} /><span>{classroom.name}</span></div>
      <header className="qb-page-heading qb-class-heading" style={themeStyle(classroom)}>
        <div className="qb-heading-icon"><ClassIcon classroom={classroom} size={24} strokeWidth={1.7} /></div>
        <div><h1>{classroom.name}</h1>{classroom.description && <p>{classroom.description}</p>}</div>
        {(canLeave || classroom.canManage) && <div className="qb-class-heading-actions">
          {classroom.canManage && <button type="button" className="qb-button small" aria-expanded={managingNotices} aria-controls="qb-class-notice-editor" onClick={() => setManagingNotices(value => !value)}><Megaphone size={14} /> 공지 관리</button>}
          {canLeave && <button type="button" className="qb-button small" disabled={leaving} onClick={askLeave} aria-haspopup="dialog"><LogOut size={14} /> {leaving ? '나가는 중…' : '클래스 나가기'}</button>}
        </div>}
      </header>
      {askingLeave && <LeaveClassDialog classroom={classroom} busy={leaving} error={leaveError} onLeave={leave} onCancel={() => setAskingLeave(false)} />}
      {managingNotices && classroom.canManage && <div id="qb-class-notice-editor" className="qb-class-notice-editor">
        <NoticePanel api={api} notify={notify} authorName={user.name} endpoint={noticePath} heading="클래스 공지" fallbackAuthor="선생님"
          hint="올린 공지는 이 클래스의 학생과 선생님에게 클래스 화면 맨 위에 보여요. 중요 공지는 눈에 띄는 색으로 맨 앞에 놓입니다. 주소(https://…)를 쓰면 링크가 돼요."
          postedMessage="공지를 올렸습니다. 클래스 화면 맨 위에 보여요." onChange={refreshNotices}
          actions={<button type="button" className="qb-icon-button" aria-label="공지 관리 닫기" title="닫기" onClick={() => setManagingNotices(false)}><X size={17} /></button>} />
      </div>}
      {(classroom.role || classroom.canManage) && <NoticeBoard api={api} endpoint={noticePath} closedKey={`qb-class-notices-closed:${classroom.id}`}
        label="클래스 공지" fallbackAuthor="선생님" version={noticeVersion} />}
      {news?.count > 0 && !onMaterials && <aside className="qb-news" aria-label="새 학습 자료 알림">
        <span className="qb-news-icon" aria-hidden="true"><BellDot size={19} /></span>
        <div className="qb-news-body">
          <strong>새 학습 자료가 {news.count}개 올라왔어요</strong>
          <ul>
            {news.materials.slice(0, 3).map(item => <li key={item.id}><button type="button" className="qb-link" onClick={() => openNews(item.id)}>{item.title}</button></li>)}
            {news.count > 3 && <li className="qb-news-more">외 {news.count - 3}개</li>}
          </ul>
        </div>
        <div className="qb-news-actions">
          <button type="button" className="qb-button small" onClick={() => openNews(null)}>학습 자료 보기</button>
          <button type="button" className="qb-icon-button" aria-label="새 자료 알림 닫기 (모두 읽음으로 표시)" title="모두 읽음으로 표시하고 닫기" onClick={readAllNews}><X size={17} /></button>
        </div>
      </aside>}
      <div className="qb-tabs" ref={tabList} role="tablist" aria-label="클래스 메뉴" onKeyDown={navigateTabs}>
        {visibleTabs.map(({ id, label, icon: Icon }, index) => (
          <button type="button" key={id} ref={node => {
            if (node) tabButtons.current.set(id, node);
            else tabButtons.current.delete(id);
          }} id={`qb-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls={`qb-panel-${id}`}
            tabIndex={tab === id ? 0 : -1} aria-keyshortcuts={`Alt+${index + 1}`} onClick={() => chooseTab(id)}>
            <Icon size={16} />{label}
            {id === 'materials' && !onMaterials && news?.count > 0 && <span className="qb-tab-badge" aria-label={`새 자료 ${news.count}개`}>{news.count}</span>}
          </button>
        ))}
        <span className="qb-tab-indicator" ref={indicator} aria-hidden="true" />
      </div>
      {visibleTabs.map(({ id }) => (
        <div key={id} className="qb-tab-panel" id={`qb-panel-${id}`} role="tabpanel" aria-labelledby={`qb-tab-${id}`} hidden={tab !== id} tabIndex={0}
          style={tab === id ? { '--qb-tab-direction': direction } : undefined}>
          {tab === id && <>
            {id === 'exams' && <ExamWorkspace classroom={classroom} user={user} api={api} notify={notify} />}
            {id === 'materials' && <MaterialsWorkspace key={materialsKey} classroom={classroom} user={user} api={api} notify={notify} />}
            {id === 'people' && <ClassPeople classroom={classroom} user={user} api={api} notify={notify} />}
            {id === 'settings' && <ClassSettings classroom={classroom} api={api} notify={notify} onSave={updateClass} onDelete={onDelete} />}
          </>}
        </div>
      ))}
    </>
  );
}

// A notice that closes itself: it waits while the pointer or focus is on it, and slides out when it goes.
function Toast({ toast, onClose }) {
  const [paused, setPaused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const resumed = useRef(false);
  const leave = useCallback(() => setLeaving(true), []);
  // The exit animation closes the notice; this is a fallback if it never runs.
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(onClose, 600);
    return () => clearTimeout(timer);
  }, [leaving, onClose]);
  useEffect(() => {
    if (paused || leaving) return;
    const timer = setTimeout(leave, resumed.current ? 2600 : toast.type === 'error' ? 8000 : 6000);
    return () => clearTimeout(timer);
  }, [paused, leaving, leave, toast.type]);
  function pause(value) {
    if (!value) resumed.current = true;
    setPaused(value);
  }
  return <div className={`qb-toast ${toast.type === 'error' ? 'qb-toast-error' : ''}`} data-leaving={leaving || undefined}
    role={toast.type === 'error' ? 'alert' : 'status'} onAnimationEnd={event => leaving && event.target === event.currentTarget && onClose()}
    onPointerEnter={() => pause(true)} onPointerLeave={() => pause(false)}
    onFocus={() => pause(true)} onBlur={event => !event.currentTarget.contains(event.relatedTarget) && pause(false)}>
    {toast.type === 'error' ? <CircleAlert size={18} /> : <Check size={18} />}
    <span>{toast.message}</span><button aria-label="알림 닫기" onClick={leave}><X size={17} /></button>
  </div>;
}

export default function Workspace({ initialUser, initialRoute = homeRoute, initialClass = null, signupApproval: initialApproval = false }) {
  const [user, setUser] = useState(initialUser);
  const [signupApproval, setSignupApproval] = useState(initialApproval);
  // The server has already read the page and class the address names (app/[[...path]]/page.jsx).
  const [page, setPage] = useState(initialRoute.page);
  const [classroom, setClassroom] = useState(initialClass);
  const [toast, setToast] = useState(null);
  const toastSequence = useRef(0);
  const [invite, setInvite] = useState('');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [revision, setRevision] = useState(0);
  // Work done inside a class (approving requests, grading, taking an exam) changes
  // the counts on the class cards, so the list reloads on the way back to it.
  const shownClass = classroom?.id ?? null;
  const previousClass = useRef(shownClass);
  useEffect(() => {
    if (previousClass.current && !shownClass) setRevision(value => value + 1);
    previousClass.current = shownClass;
  }, [shownClass]);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const searchField = useRef(null);
  const helpDialog = useRef(null);
  const notify = useCallback((message, type = 'success') => setToast({ message, type, id: ++toastSequence.current }), []);
  const { classes, invitations, loading } = useClassrooms(user, search, revision, notify);
  const liveRooms = useLiveRooms(Boolean(user && !user.mustChangePassword) && page === 'classes' && !classroom);
  // The class an invite link leads to, or why it no longer works.
  const [invitePreview, setInvitePreview] = useState(null);
  useEffect(() => {
    setInvitePreview(null);
    if (!invite) return;
    let live = true;
    api('/api/auth/invite-preview', { method: 'POST', body: { token: invite } })
      .then(({ invite: item }) => live && setInvitePreview(item))
      .catch(error => live && setInvitePreview({ error: error.message }));
    return () => { live = false; };
  }, [invite]);

  function clearInvite() {
    const url = new URL(window.location.href);
    url.hash = '';
    url.searchParams.delete('invite');
    window.history.replaceState(null, '', url);
    setInvite('');
  }

  // An invite link opened in a tab that already shows the app only changes the hash.
  useEffect(() => {
    function readInvite() {
      const { hash, search: query } = window.location;
      setInvite(new URLSearchParams(hash.slice(1)).get('invite') || new URLSearchParams(query).get('invite') || '');
    }
    readInvite();
    window.addEventListener('hashchange', readInvite);
    return () => window.removeEventListener('hashchange', readInvite);
  }, []);

  useEffect(() => {
    if (initialUser !== undefined) return;
    api('/api/auth/me').then(({ user: current, signupApproval: approval }) => {
      setSignupApproval(Boolean(approval));
      setUser(current);
    }).catch(error => {
      setUser(null);
      notify(error.message, 'error');
    });
  }, [initialUser, notify]);

  const openedClass = useRef(initialClass?.id ?? null);
  useEffect(() => {
    openedClass.current = classroom?.id ?? null;
  }, [classroom]);
  const signedIn = Boolean(user && !user.mustChangePassword);
  useEffect(() => {
    if (!signedIn) return;
    let controller = new AbortController();
    // Shows the page and class named in the address bar: on load, and when back/forward moves between them.
    function show() {
      const route = readRoute();
      setPage(route.page);
      setSearch('');
      setSearchInput('');
      const classId = route.class;
      if (!classId) {
        setClassroom(null);
        return;
      }
      if (openedClass.current === classId) return;
      controller.abort();
      controller = new AbortController();
      api(`/api/classes/${encodeURIComponent(classId)}`, { signal: controller.signal }).then(({ class: item }) => {
        if (readRoute().class !== classId) return;
        if (item.role || item.canManage) setClassroom(item);
        else writeRoute({ class: null }, { push: false });
      }).catch(error => {
        if (error.name === 'AbortError') return;
        notify(error.message, 'error');
        // The list is what shows, so the address says so too.
        if (readRoute().class === classId) writeRoute({ class: null }, { push: false });
      });
    }
    function historyMoved() {
      if (!mayLeaveWorkspace()) {
        settleHistory(true);
        return;
      }
      const classId = readRoute().class;
      if (openedClass.current && openedClass.current !== classId) setClassroom(null);
      show();
      settleHistory();
      window.scrollTo(0, 0);
    }
    show();
    settleHistory();
    window.addEventListener('popstate', historyMoved);
    return () => {
      controller.abort();
      window.removeEventListener('popstate', historyMoved);
    };
  }, [signedIn, notify]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // 접속 중: while the app is open and on screen, tell the server once a minute that this account
  // is still here (and at once on coming back to the tab). A hidden tab stops, so it goes quiet.
  useEffect(() => {
    if (!signedIn) return;
    function ping() {
      if (document.visibilityState === 'visible') api('/api/auth/ping', { method: 'POST' }).catch(() => {});
    }
    const timer = window.setInterval(ping, 60_000);
    document.addEventListener('visibilitychange', ping);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', ping);
    };
  }, [signedIn]);

  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    function shortcut(event) {
      if (ignoresShortcut(event) || event.altKey || event.ctrlKey || event.metaKey || helpDialog.current?.open) return;
      if (event.key === '?' || (event.shiftKey && event.code === 'Slash')) {
        event.preventDefault();
        helpDialog.current?.showModal();
      } else if (event.key === '/' && searchField.current) {
        event.preventDefault();
        searchField.current.focus();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [user]);


  // The spotlight's button: the class's deck, opened straight on its live quiz. A class the search
  // left out of the list is fetched first.
  async function openLive(room, listed) {
    if (!mayLeaveWorkspace()) return;
    let item = listed;
    try {
      item ??= (await api(`/api/classes/${encodeURIComponent(room.classId)}`)).class;
    } catch (error) {
      notify(error.message, 'error');
      return;
    }
    openLiveOn(room.materialId);
    writeRoute({ page: 'classes', class: item.id, tab: 'materials', exam: null, attempt: null, material: room.materialId });
    setPage('classes');
    setClassroom(item);
    setSearch('');
    setSearchInput('');
    window.scrollTo(0, 0);
  }

  function navigate(next, item = null, confirmed = false) {
    if (!confirmed && !mayLeaveWorkspace()) return;
    setPage(next);
    setClassroom(item);
    setSearch('');
    setSearchInput('');
    writeRoute({ page: next, class: item?.id ?? null, tab: 'exams', exam: null, attempt: null, material: null });
    window.scrollTo(0, 0);
  }

  async function logout() {
    if (!mayLeaveWorkspace()) return;
    try {
      await api('/api/auth/logout', { method: 'POST' });
      navigate('classes', null, true);
      setUser(null);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function createClass(event) {
    event.preventDefault();
    setCreating(true);
    try {
      const body = Object.fromEntries(new FormData(event.currentTarget));
      const { class: item } = await api('/api/classes', { method: 'POST', body });
      setCreateOpen(false);
      setNewName('');
      setRevision(value => value + 1);
      navigate('classes', item);
      notify('클래스를 만들었습니다.');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setCreating(false);
    }
  }

  async function join(item) {
    try {
      const { status, class: joined } = await api(`/api/classes/${item.id}/join`, { method: 'POST' });
      setRevision(value => value + 1);
      if (status === 'approved' && joined) {
        navigate('classes', joined);
        notify(`${joined.name} 클래스에 참여했습니다.`);
      } else {
        notify('클래스에 가입을 신청했습니다.');
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function accept(path, body) {
    try {
      const { class: item } = await api(path, { method: 'POST', body });
      if (body?.token) clearInvite();
      setRevision(value => value + 1);
      navigate('classes', item);
      notify('클래스에 참여했습니다.');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const nav = [
    { id: 'classes', label: '내 클래스', icon: SquareStack },
    { id: 'discover', label: '클래스 찾기', icon: Compass },
    ...(user?.role === 'admin' ? [{ id: 'admin', label: '관리', icon: ShieldCheck }] : []),
    ...(user ? [{ id: 'mcp', label: 'MCP 연결', icon: Workflow }] : []),
  ];
  const listed = classes.filter(item => page === 'classes' ? item.role || item.canManage : item.visibility !== 'private');
  let content;

  if (user === undefined) {
    content = <main className="qb-loading"><Wordmark /><p role="status">학습실을 열고 있습니다.</p></main>;
  } else if (!user) {
    content = <Entry onLogin={setUser} invite={invite} invitePreview={invitePreview} approval={signupApproval} onInvited={(account, item) => {
      clearInvite();
      setRevision(value => value + 1);
      navigate('classes', item, true);
      setUser(account);
      notify(`${item.name} 클래스에 들어왔습니다.`);
    }} />;
  } else if (user.mustChangePassword) {
    content = <main className="qb-loading"><Wordmark /><PasswordForm user={user} onChange={setUser} notify={notify} onLogout={logout} /></main>;
  } else {
    content = (
      <div className="qb-app">
        <KeyboardHelp dialog={helpDialog} classroom={classroom} classSearch={page === 'classes' || page === 'discover'} />
        <a className="qb-skip" href="#workspace" onClick={event => { event.preventDefault(); document.getElementById('workspace')?.focus(); }}>본문으로 건너뛰기</a>
        <aside className="qb-sidebar">
          <Wordmark onClick={() => navigate('classes')} />
          <nav aria-label="주 메뉴">
            {nav.map(({ id, label, icon: Icon }) => (
              <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon size={18} strokeWidth={1.85} />{label}</button>
            ))}
          </nav>
          <div className="qb-side-bottom">
            <button className="qb-profile" aria-label="내 계정" onClick={() => navigate('account')}>
              <span className="qb-avatar">{user.name.slice(0, 1)}</span>
              <span><b>{user.name}</b><small>{user.role === 'admin' ? roleNames.admin : user.username}</small></span>
              <Settings size={16} />
            </button>
            <InstallApp />
            <button className="qb-sign-out qb-keyboard-trigger" onClick={() => helpDialog.current?.showModal()} aria-keyshortcuts="?"><Keyboard size={17} /><span>단축키</span></button>
            <button className="qb-sign-out" onClick={logout}><LogOut size={17} />로그아웃</button>
          </div>
        </aside>
        <main className="qb-main" id="workspace" tabIndex={-1}>
          {classroom ? <ClassPage key={classroom.id} classroom={classroom} user={user} notify={notify} updateClass={item => { setClassroom(item); setRevision(value => value + 1); }} goBack={() => navigate('classes')} onLeave={item => {
            setRevision(value => value + 1);
            navigate('classes', null, true);
            notify(`${item.name} 클래스에서 나왔습니다.`);
          }} onDelete={item => {
            setRevision(value => value + 1);
            navigate('classes', null, true);
            notify(`${item.name} 클래스를 삭제했습니다.`);
          }} /> : (
            <>
              {(page === 'classes' || page === 'discover') && <>
                {page === 'classes' && <NoticeBoard api={api} />}
                <header className="qb-page-heading">
                  <div><h1>{page === 'classes' ? '내 클래스' : '클래스 찾기'}</h1><p>{page === 'classes' ? '클래스를 열어 시험과 학습 자료를 확인하세요.' : '공개 클래스에는 바로 참여하고, 일부 공개 클래스에는 가입을 신청하세요.'}</p></div>
                  {page === 'classes' && <button className="qb-button primary" onClick={() => setCreateOpen(open => !open)}><Plus size={18} /> 클래스 만들기</button>}
                </header>
                {page === 'classes' && <LiveSpotlight rooms={liveRooms} classes={classes} onOpen={openLive} />}
                {page === 'classes' && <InviteSection invite={invite} invitePreview={invitePreview} invitations={invitations} accept={accept} dismiss={clearInvite} />}
                {page === 'classes' && createOpen && <section className="qb-panel qb-create">
                  <h2>새 클래스</h2>
                  <p className="qb-hint">만든 클래스에서는 내가 선생님(소유자)이 됩니다. 학생은 공개 범위에 따라 클래스 찾기에서 들어오거나, 구성원 메뉴의 초대 링크로 부를 수 있습니다.</p>
                  <form className="qb-form" onSubmit={createClass}>
                    <label>클래스 이름<input name="name" required maxLength="100" onChange={event => setNewName(event.target.value)} /></label>
                    <label>설명<textarea name="description" rows={3} maxLength="1000" /></label>
                    <ClassThemeFields name={newName} />
                    <VisibilityField defaultValue="private" />
                    <div className="qb-actions"><button className="qb-button primary" disabled={creating}>클래스 만들기</button><button type="button" className="qb-button" onClick={() => setCreateOpen(false)}>취소</button></div>
                  </form>
                </section>}
                <form className="qb-search" onSubmit={event => { event.preventDefault(); setSearch(searchInput.trim()); }}>
                  <Search size={17} aria-hidden="true" /><input ref={searchField} aria-keyshortcuts="/" aria-label="클래스 검색" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="클래스 이름 또는 설명" maxLength={120} />
                  <button className="qb-button" type="submit">검색</button>
                  {searchInput && <button className="qb-link" type="button" onClick={() => { setSearch(''); setSearchInput(''); searchField.current?.focus(); }}>초기화</button>}
                </form>
                {loading ? <MotionSkeleton label="클래스를 불러오는 중입니다." /> : listed.length || (page === 'classes' && !search) ? (
                  <div className="qb-class-grid">
                    {listed.map((item, index) => <ClassCard key={item.id} index={index} classroom={item} onOpen={item => navigate('classes', item)} onJoin={join} />)}
                    {page === 'classes' && !search && <AddClassCard index={listed.length} onFind={() => navigate('discover')} />}
                  </div>
                ) : (
                  <div className="qb-empty"><BookOpen size={25} /><h2>{search ? '검색 결과가 없습니다' : page === 'discover' ? '공개 클래스가 없습니다' : '참여 중인 클래스가 없습니다'}</h2>
                    {page === 'classes' && !search && <button className="qb-link" onClick={() => navigate('discover')}>공개 클래스 찾기 <ArrowRight size={15} /></button>}
                  </div>
                )}
              </>}
              {page === 'admin' && user.role === 'admin' && <><header className="qb-page-heading"><div><h1>관리</h1><p>공지, 가입 신청과 계정, AI 도우미와 사용 기록을 관리하세요. 선생님·학생 역할은 클래스마다 정해집니다.</p></div></header><NoticePanel api={api} notify={notify} authorName={user.name} /><AccountPanel api={api} notify={notify} /><AiSettingsPanel api={api} notify={notify} /><AiLogPanel api={api} /></>}
              {page === 'mcp' && <><header className="qb-page-heading"><div><h1>MCP 연결</h1><p>AI 앱을 연결해 말로 시험을 만들고, 채점하고, 클래스를 관리하세요.</p></div></header><McpWorkspace api={api} notify={notify} /></>}
              {page === 'account' && <><header className="qb-page-heading"><div><h1>내 계정</h1><p>{user.name} · {user.username}</p></div></header>
                <div className="qb-account-stack">
                  <section className="qb-panel qb-display-settings" aria-labelledby="qb-display-title">
                    <h2 id="qb-display-title">화면 설정</h2>
                    <p>이 브라우저에만 저장됩니다.</p>
                    <MotionSetting />
                  </section>
                  <PasswordForm user={user} onChange={setUser} notify={notify} />
                </div>
              </>}
            </>
          )}
        </main>
      </div>
    );
  }
  return <RouteProvider value={initialRoute}>
    {content}
    {toast && <Toast key={toast.id} toast={toast} onClose={() => setToast(current => current?.id === toast.id ? null : current)} />}
  </RouteProvider>;
}
