'use client';

import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Copy, History, Link2, Pencil, Plus, Search, Share2, Trash2, UserRoundCheck, X } from 'lucide-react';
import { VisibilityField } from './classVisibility.jsx';
import { ClassThemeFields } from './ClassTheme.jsx';
import StudentLearningDialog from './StudentLearningDialog.jsx';

const roles = { admin: '관리자', user: '일반', owner: '소유자', teacher: '선생님', student: '학생' };
const statuses = { active: '승인됨', pending: '승인 대기', rejected: '반려됨', disabled: '사용 중지' };
const dateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const blankAccount = () => ({ name: '', username: '', password: '' });
const inviteUrl = token => `${window.location.origin}/#invite=${encodeURIComponent(token)}`;
const optionalNumber = value => (value === '' || value == null ? null : Number(value));

function Panel({ title, action, children }) {
  return <section className="qb-panel qb-people-panel"><header><h2>{title}</h2>{action}</header>{children}</section>;
}

const joinedFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium' });
const seenThisYear = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// How long ago, as people say it (방금 전, 12분 전, 3시간 전, 5일 전); nothing past a month, where the date says enough.
function ago(at) {
  const minutes = Math.max(0, Math.floor((Date.now() - at.getTime()) / 60000));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  return minutes < 1 ? '방금 전' : minutes < 60 ? `${minutes}분 전` : hours < 24 ? `${hours}시간 전` : days < 30 ? `${days}일 전` : '';
}

// 최종 접속 at the minute: 12월 8일 오후 3:12 this year, 2025. 3. 4. 오후 6:05 before.
const seenAt = at => (at.getFullYear() === new Date().getFullYear() ? seenThisYear : dateFormat).format(at);

function Online() {
  return <span className="qb-online"><span className="qb-online-dot" aria-hidden="true" />접속 중</span>;
}

// 최근 접속: 접속 중 while the account has the app open, otherwise how long ago and the exact time.
function LastSeen({ value, online }) {
  if (online) return <Online />;
  if (!value) return <small className="qb-last-seen">기록 없음</small>;
  const at = new Date(value);
  const relative = ago(at);
  return <time className="qb-last-seen" dateTime={at.toISOString()}>
    {relative && <span>{relative}</span>}<small>{seenAt(at)}</small>
  </time>;
}

function Joined({ value }) {
  if (!value) return null;
  const at = new Date(value);
  return <time className="qb-joined" dateTime={at.toISOString()} title={dateFormat.format(at)}>{joinedFormat.format(at)}</time>;
}

function AccountRow({ account, onChange, onRemove, index }) {
  return (
    <fieldset className="qb-account-fields">
      <legend>새 계정 {index + 1}</legend>
      <label>실명<input required value={account.name} onChange={event => onChange('name', event.target.value)} maxLength={80} autoComplete="off" /></label>
      <label>아이디<input required value={account.username} onChange={event => onChange('username', event.target.value)} maxLength={32} autoComplete="off" /></label>
      <label>임시 비밀번호<input required value={account.password} onChange={event => onChange('password', event.target.value)} type="password" minLength={8} maxLength={128} autoComplete="new-password" /></label>
      {onRemove && <button type="button" className="qb-link" onClick={onRemove}>행 삭제</button>}
    </fieldset>
  );
}

function ResetPassword({ item, onSave, onCancel, busy, submitLabel = '초기화', focus = false }) {
  return <form className="qb-form qb-reset" onSubmit={event => {
    event.preventDefault();
    onSave(new FormData(event.currentTarget).get('temporaryPassword'));
  }}>
    <label>{item.name}님의 새 임시 비밀번호<input autoComplete="new-password" name="temporaryPassword" required minLength={8} maxLength={128} type="password" disabled={busy} autoFocus={focus} /></label>
    <div className="qb-actions"><button className="qb-button primary" disabled={busy}>{submitLabel}</button><button type="button" className="qb-button" onClick={onCancel} disabled={busy}>취소</button></div>
  </form>;
}

function ConfirmAccountDeletion({ item, onDelete, onCancel, busy }) {
  const dialog = useRef(null);
  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="qb-panel qb-people-panel qb-delete-dialog" aria-labelledby="qb-delete-account-title"
      onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
      <header><h2 id="qb-delete-account-title">{item.name}님 계정 삭제</h2></header>
      <div className="qb-form">
        <p>계정과 개인 응시 기록, 과제 제출, 학습 진도가 영구 삭제됩니다. 클래스의 시험 및 학습 자료는 보관됩니다.</p>
        <div className="qb-actions">
          <button type="button" className="qb-button" onClick={onCancel} disabled={busy} autoFocus>취소</button>
          <button type="button" className="qb-button qb-danger-button" onClick={onDelete} disabled={busy}>영구 삭제</button>
        </div>
      </div>
    </dialog>
  );
}

const accountProfile = ({ name, username }) => ({ name, username });
const searchAccount = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase();

function EditAccountDialog({ item, api, onUpdated, onClose }) {
  const dialog = useRef(null);
  const passwordTrigger = useRef(null);
  const writing = useRef(false);
  const titleId = useId();
  const usernameHintId = useId();
  const endpoint = `/api/admin/users/${item.id}`;
  const [detail, setDetail] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [draft, setDraft] = useState(() => accountProfile(item));
  const [classRoles, setClassRoles] = useState({});
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [pending, setPending] = useState(null);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);
  useEffect(() => {
    const request = new AbortController();
    api(endpoint, { signal: request.signal }).then(result => {
      if (request.signal.aborted) return;
      setDetail(result);
      setDraft(accountProfile(result.user));
    }).catch(error => {
      if (!request.signal.aborted) setLoadError(error.message || '계정 정보를 불러오지 못했습니다.');
    });
    return () => request.abort();
  }, [api, endpoint, retry]);

  function close() {
    if (!writing.current) dialog.current?.close();
  }

  async function run(target, action) {
    if (writing.current) return;
    writing.current = true;
    setPending(target);
    setFeedback(null);
    try {
      const message = await action();
      setFeedback({ target, message });
    } catch (error) {
      setFeedback({ target, error: true, message: error.message || '변경 사항을 저장하지 못했습니다.' });
    } finally {
      writing.current = false;
      setPending(null);
    }
  }

  const account = detail?.user ?? item;
  const name = draft.name.trim();
  const username = draft.username.trim().toLowerCase();
  const profileChanged = name !== account.name || username !== account.username;
  const busy = pending !== null;

  async function patchAccount(body) {
    const { user } = await api(endpoint, { method: 'PATCH', body });
    // A save answers with the profile alone; 최근 접속 and 접속 중 stay as loaded.
    setDetail(current => ({ ...current, user: { ...current.user, ...user } }));
    onUpdated(user);
    return user;
  }

  function saveProfile(event) {
    event.preventDefault();
    if (!profileChanged) return;
    run('profile', async () => {
      if (!name) throw new Error('실명을 입력해 주세요.');
      if (!/^[a-z0-9_][a-z0-9_.-]{2,31}$/.test(username)) {
        throw new Error('아이디는 영문, 숫자, 밑줄, 점 또는 하이픈으로 3~32자 입력해 주세요.');
      }
      const body = {};
      if (name !== account.name) body.name = name;
      if (username !== account.username) body.username = username;
      setDraft(accountProfile(await patchAccount(body)));
      return '계정 정보를 수정했습니다.';
    });
  }

  function saveRole(event, membership, role) {
    event.preventDefault();
    if (membership.role === 'owner' || role === membership.role) return;
    run(membership.classId, async () => {
      await api(`/api/classes/${membership.classId}/members/${item.id}`, { method: 'PATCH', body: { role } });
      setDetail(current => ({
        ...current,
        memberships: current.memberships.map(entry => entry.classId === membership.classId ? { ...entry, role } : entry),
      }));
      setClassRoles(current => {
        const next = { ...current };
        delete next[membership.classId];
        return next;
      });
      return `${membership.className}의 역할을 변경했습니다.`;
    });
  }

  function closePassword() {
    setPasswordOpen(false);
    window.requestAnimationFrame(() => passwordTrigger.current?.focus());
  }

  function resetPassword(temporaryPassword) {
    run('password', async () => {
      await patchAccount({ temporaryPassword });
      closePassword();
      return '임시 비밀번호를 설정했습니다.';
    });
  }

  function clearFeedback(target) {
    setFeedback(current => current?.target === target ? null : current);
  }

  const feedbackAt = target => feedback?.target === target
    ? <p className={feedback.error ? 'qb-account-edit-error' : 'qb-account-edit-success'} role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>
    : null;
  return (
    <dialog className="qb-panel qb-people-panel qb-edit-account-dialog" ref={dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }} onClose={onClose}>
      <header>
        <div><h2 id={titleId}>계정 정보 수정</h2><p className="qb-account-edit-account">{account.name} · {account.username}</p></div>
        <button type="button" className="qb-icon-button" aria-label="계정 정보 수정 닫기" onClick={close} disabled={busy} autoFocus><X size={19} /></button>
      </header>
      {loadError ? <div className="qb-load-error" role="alert"><p>{loadError}</p>
        <button type="button" className="qb-button small" onClick={() => { setLoadError(''); setRetry(value => value + 1); }}>다시 시도</button>
      </div> : !detail ? <p role="status">계정 정보를 불러오는 중입니다.</p> : (
        <div className="qb-account-edit-sections" aria-busy={busy}>
          <section className="qb-account-edit-section">
            <h3>기본 정보</h3>
            <dl className="qb-account-edit-meta">
              <div><dt>가입일</dt><dd>{account.createdAt ? dateFormat.format(new Date(account.createdAt)) : '알 수 없음'}</dd></div>
              <div><dt>최종 접속</dt><dd>{account.online ? <Online />
                : account.lastSeenAt ? <>{dateFormat.format(new Date(account.lastSeenAt))}
                  {ago(new Date(account.lastSeenAt)) && <small> · {ago(new Date(account.lastSeenAt))}</small>}</>
                : '기록 없음'}</dd></div>
            </dl>
            <form className="qb-form" onSubmit={saveProfile}>
              <div className="qb-account-edit-fields">
                <label>실명<input value={draft.name} required maxLength={80} autoComplete="off" disabled={busy}
                  onChange={event => { setDraft({ ...draft, name: event.target.value }); clearFeedback('profile'); }} /></label>
                <label>로그인 아이디<input value={draft.username} required maxLength={32} autoComplete="off" autoCapitalize="none" spellCheck={false}
                  aria-describedby={usernameHintId} disabled={busy}
                  onChange={event => { setDraft({ ...draft, username: event.target.value }); clearFeedback('profile'); }} /></label>
              </div>
              <p id={usernameHintId} className="qb-hint">아이디를 변경하면 다음 로그인부터 새 아이디를 사용합니다.</p>
              {feedbackAt('profile')}
              <div className="qb-actions"><button className="qb-button primary" disabled={busy || !profileChanged}>{pending === 'profile' ? '저장 중…' : '정보 저장'}</button></div>
            </form>
          </section>
          <section className="qb-account-edit-section">
            <h3>클래스 역할</h3>
            {detail.memberships.length ? <ul className="qb-account-edit-roles">
              {detail.memberships.map(membership => {
                const role = classRoles[membership.classId] ?? membership.role;
                return <li key={membership.classId}>
                  {membership.role === 'owner' ? <div className="qb-account-edit-role">
                    <strong>{membership.className}</strong><span className="qb-status">소유자</span>
                  </div> : <form className="qb-form qb-account-edit-role" onSubmit={event => saveRole(event, membership, role)}>
                    <strong>{membership.className}</strong>
                    <select aria-label={membership.className + ' 역할'} value={role} disabled={busy} onChange={event => {
                      const value = event.target.value;
                      setClassRoles(current => ({ ...current, [membership.classId]: value }));
                      clearFeedback(membership.classId);
                    }}>
                      <option value="student">학생</option><option value="teacher">선생님</option>
                    </select>
                    <button className="qb-button small" disabled={busy || membership.role === role}>{pending === membership.classId ? '저장 중…' : '역할 저장'}</button>
                  </form>}
                  {feedbackAt(membership.classId)}
                </li>;
              })}
            </ul> : <p className="qb-account-edit-account">소속 클래스가 없습니다.</p>}
            {detail.memberships.some(entry => entry.role === 'owner') && <p className="qb-account-edit-account">소유권 이전은 클래스의 구성원 관리에서 할 수 있습니다.</p>}
          </section>
          {account.status === 'active' && <section className="qb-account-edit-section">
            <div className="qb-account-edit-password-head"><h3>비밀번호</h3>
              {!passwordOpen && <button type="button" className="qb-button small" ref={passwordTrigger} disabled={busy} aria-expanded={false}
                onClick={() => { clearFeedback('password'); setPasswordOpen(true); }}>비밀번호 재설정</button>}
            </div>
            {passwordOpen && <>
              <p className="qb-account-edit-account">재설정하면 기존 로그인이 종료됩니다. 사용자는 다음 로그인 때 비밀번호를 바꿔야 합니다.</p>
              <ResetPassword item={account} busy={busy} onSave={resetPassword} onCancel={() => {
                clearFeedback('password');
                closePassword();
              }} submitLabel="임시 비밀번호 설정" focus />
            </>}
            {feedbackAt('password')}
          </section>}
        </div>
      )}
    </dialog>
  );
}

export function AccountPanel({ api, notify }) {
  const [users, setUsers] = useState(null);
  const [accounts, setAccounts] = useState([blankAccount()]);
  const [bulk, setBulk] = useState('');
  const [creating, setCreating] = useState(false);
  const [reset, setReset] = useState(null);
  const [deletion, setDeletion] = useState(null);
  const [editing, setEditing] = useState(null);
  const [learning, setLearning] = useState(null);
  const accountDialogTrigger = useRef(null);
  const searchInput = useRef(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const [loadError, setLoadError] = useState('');
  const refresh = useCallback(async () => {
    const result = await api('/api/admin/users');
    setUsers(result.users);
    setLoadError('');
  }, [api]);
  const load = useCallback(() => refresh().catch(error => setLoadError(error.message || '계정 목록을 불러오지 못했습니다.')), [refresh]);

  useEffect(() => { load(); }, [load]);

  // 접속 중 and 최근 접속 change on their own: refresh them every minute while the list is on
  // screen, in place, so rows do not move under the administrator's pointer.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api('/api/admin/users').then(result => {
        const fresh = new Map(result.users.map(user => [user.id, user]));
        setUsers(current => current?.map(row => {
          const next = fresh.get(row.id);
          return next ? { ...row, lastSeenAt: next.lastSeenAt, online: next.online } : row;
        }) ?? current);
      }).catch(() => {});
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [api]);

  async function save(event) {
    event.preventDefault();
    const lines = bulk.trim() ? bulk.trim().split(/\r?\n/) : [];
    // A fourth column (an old 학생/선생님 role) is ignored: roles are given per class.
    const pasted = lines.map(line => {
      const [name, username, password] = line.split('\t').map(value => value?.trim());
      return { name, username, password };
    });
    if (pasted.some(row => !row.name || !row.username || !row.password)) {
      notify('붙여넣은 각 줄에 실명, 아이디, 임시 비밀번호를 입력해 주세요.', 'error');
      return;
    }
    const rows = [...accounts.filter(row => row.name || row.username || row.password), ...pasted];
    if (!rows.length) {
      notify('만들 계정을 입력해 주세요.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api('/api/admin/users', { method: 'POST', body: { accounts: rows } });
      setAccounts([blankAccount()]);
      setBulk('');
      setCreating(false);
      notify(`계정 ${rows.length}개를 만들었습니다.`);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function change(item, body) {
    setBusy(true);
    try {
      await api(`/api/admin/users/${item.id}`, { method: 'PATCH', body });
      setReset(null);
      notify(body.temporaryPassword ? '임시 비밀번호를 설정했습니다.' : '계정 상태를 변경했습니다.');
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(item) {
    setBusy(true);
    try {
      await api(`/api/admin/users/${item.id}`, { method: 'DELETE' });
      if (reset?.id === item.id) setReset(null);
      setDeletion(null);
      notify('계정을 삭제했습니다.');
      await refresh();
    } catch (error) {
      setDeletion(null);
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function closeAccountDialog() {
    setEditing(null);
    setLearning(null);
    window.requestAnimationFrame(() => {
      const target = accountDialogTrigger.current?.isConnected ? accountDialogTrigger.current : searchInput.current;
      target?.focus();
    });
  }

  const lookup = searchAccount(query.trim());
  const rows = users?.filter(user => (filter === 'all' || user.status === filter)
    && (!lookup || searchAccount(user.name).includes(lookup) || searchAccount(user.username).includes(lookup)));
  return (
    <div className="qb-people-stack">
      {creating && <Panel title="계정 등록">
        <form className="qb-form" onSubmit={save}>
          {accounts.map((account, index) => (
            <AccountRow key={index} index={index} account={account}
              onChange={(key, value) => setAccounts(current => current.map((row, i) => i === index ? { ...row, [key]: value } : row))}
              onRemove={() => setAccounts(current => current.filter((_, i) => i !== index))}
            />
          ))}
          <div><button type="button" className="qb-link" onClick={() => setAccounts(current => [...current, blankAccount()])}><Plus size={16} /> 행 추가</button></div>
          <label>스프레드시트에서 붙여넣기<textarea rows={3} value={bulk} onChange={event => setBulk(event.target.value)} placeholder="실명, 아이디, 임시 비밀번호 순서의 탭 구분 데이터" /></label>
          <p className="qb-hint">한 번에 100명까지 등록할 수 있습니다. 새 계정은 첫 로그인 때 비밀번호를 바꿉니다. 선생님·학생 역할은 클래스마다 정해집니다.</p>
          <div className="qb-actions"><button className="qb-button primary" disabled={busy} formNoValidate>계정 등록</button><button type="button" className="qb-button" onClick={() => { setCreating(false); setAccounts([blankAccount()]); setBulk(''); }}>취소</button></div>
        </form>
      </Panel>}
      <Panel title="계정 목록" action={!creating && <button className="qb-button primary" onClick={() => setCreating(true)}><Plus size={17} /> 계정 등록</button>}>
        <div className="qb-account-filter">
          <label className="qb-filter">계정 상태<select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">전체</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="qb-account-search"><Search size={16} aria-hidden="true" /><span className="qb-visually-hidden">계정 검색</span><input type="search" ref={searchInput} value={query} onChange={event => setQuery(event.target.value)} placeholder="실명 또는 아이디 검색" /></label>
        </div>
        {rows?.length ? <div className="qb-table-scroll"><table className="qb-table qb-account-table">
          <thead><tr><th scope="col">실명 / 아이디</th><th scope="col">계정</th><th scope="col">상태</th><th scope="col">최근 접속</th><th scope="col">가입일</th><th scope="col">관리</th></tr></thead>
          <tbody>{rows.map(item => <Fragment key={item.id}><tr data-open={reset?.id === item.id || undefined}>
            <td><b>{item.name}</b><small>{item.username}</small></td><td>{roles[item.role]}</td><td><span className={`qb-status qb-status-${item.status}`}>{statuses[item.status]}</span></td>
            <td><LastSeen value={item.lastSeenAt} online={item.online} /></td><td><Joined value={item.createdAt} /></td>
            <td>{item.role !== 'admin' && <div className="qb-actions">
              <button type="button" className="qb-button small" disabled={busy} aria-haspopup="dialog" aria-label={`${item.name} 학습 기록`}
                onClick={event => { accountDialogTrigger.current = event.currentTarget; setReset(null); setLearning(item); }}><History size={14} aria-hidden="true" /> 학습 기록</button>
              <button type="button" className="qb-button small" disabled={busy} aria-haspopup="dialog"
                onClick={event => { accountDialogTrigger.current = event.currentTarget; setReset(null); setEditing(item); }}><Pencil size={14} aria-hidden="true" /> 정보 수정</button>
              {item.status !== 'active' && <button className="qb-button small" disabled={busy} onClick={() => change(item, { status: 'active' })}>{item.status === 'pending' ? '승인' : '사용 허용'}</button>}
              {item.status === 'pending' && <button className="qb-button small" disabled={busy} onClick={() => change(item, { status: 'rejected' })}>반려</button>}
              {item.status === 'active' && <><button className="qb-button small" disabled={busy} aria-expanded={reset?.id === item.id} onClick={() => setReset(reset?.id === item.id ? null : item)}>비밀번호 초기화</button><button className="qb-button small" disabled={busy} onClick={() => change(item, { status: 'disabled' })}>사용 중지</button></>}
              <button className="qb-button small" disabled={busy} onClick={() => setDeletion(item)}>계정 삭제</button>
            </div>}</td>
          </tr>
          {reset?.id === item.id && <tr className="qb-row-panel"><td colSpan={6}>
            <ResetPassword key={reset.id} item={reset} onSave={temporaryPassword => change(reset, { temporaryPassword })} onCancel={() => setReset(null)} busy={busy} />
          </td></tr>}</Fragment>)}</tbody>
        </table></div> : loadError ? <div className="qb-load-error" role="alert"><p>{loadError}</p><button className="qb-button small" onClick={load}>다시 시도</button></div>
          : <p role="status">{rows ? '해당하는 계정이 없습니다.' : '계정을 불러오는 중입니다.'}</p>}
        {editing && <EditAccountDialog key={editing.id} item={editing} api={api}
          onUpdated={user => setUsers(current => current.map(row => row.id === user.id ? { ...row, ...user } : row))}
          onClose={closeAccountDialog} />}
        {learning && <StudentLearningDialog key={learning.id} student={learning} api={api} onClose={closeAccountDialog} />}
        {deletion && <ConfirmAccountDeletion item={deletion} onDelete={() => remove(deletion)} onCancel={() => setDeletion(null)} busy={busy} />}
      </Panel>
    </div>
  );
}

export function ClassPeople({ classroom, user, api, notify }) {
  const [overview, setOverview] = useState({ members: [], requests: [], invites: [] });
  const [inviteMode, setInviteMode] = useState('link');
  const [lastInvite, setLastInvite] = useState('');
  // The server keeps only a hash of each link, so the links made in this browser are
  // remembered here to be copied again later.
  const linkStore = `qb-invite-links:${classroom.id}`;
  const [links, setLinks] = useState({});
  useEffect(() => {
    try { setLinks(JSON.parse(localStorage.getItem(linkStore)) || {}); } catch { setLinks({}); }
  }, [linkStore]);
  function rememberLinks(next) {
    setLinks(next);
    try { localStorage.setItem(linkStore, JSON.stringify(next)); } catch {}
  }
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/classes/${classroom.id}`;

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const refresh = useCallback(async () => {
    const [{ members, requests }, { invites }] = await Promise.all([api(`${base}/members`), api(`${base}/invites`)]);
    setOverview({ members, requests, invites });
    setLoaded(true);
    setLoadError('');
  }, [api, base]);
  const load = useCallback(() => refresh().catch(error => setLoadError(error.message || '구성원 정보를 불러오지 못했습니다.')), [refresh]);

  useEffect(() => { load(); }, [load]);
  const pending = loadError ? <div className="qb-load-error" role="alert"><p>{loadError}</p><button className="qb-button small" onClick={load}>다시 시도</button></div>
    : <p role="status">불러오는 중입니다.</p>;

  async function run(action) {
    setBusy(true);
    try {
      await action();
      setConfirm(null);
      await refresh();
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function invite(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const byAccount = inviteMode === 'account';
    const body = byAccount
      ? { role: data.role, username: data.username, expiresInHours: Number(data.expiresInHours) }
      : { role: data.role, expiresInHours: optionalNumber(data.expiresInHours), maxUses: optionalNumber(data.maxUses) };
    run(async () => {
      const { invite } = await api(`${base}/invites`, { method: 'POST', body });
      if (byAccount) {
        setLastInvite('');
        event.target.reset?.();
        notify('계정에 초대를 보냈습니다. 그 계정으로 로그인하면 내 클래스에서 수락할 수 있습니다.');
        return;
      }
      const url = inviteUrl(invite.token);
      setLastInvite(url);
      rememberLinks({ ...links, [invite.id]: url });
      notify('초대 링크를 만들었습니다.');
    });
  }

  async function copyInvite(url) {
    try {
      await navigator.clipboard.writeText(url);
      notify('초대 링크를 복사했습니다.');
    } catch {
      notify('링크를 선택해 복사해 주세요.', 'error');
    }
  }

  async function shareInvite(url) {
    try {
      await navigator.share({ title: `${classroom.name} 초대`, text: `${classroom.name} 클래스 초대 링크입니다.`, url });
    } catch (error) {
      if (error?.name !== 'AbortError') copyInvite(url);
    }
  }

  function changeRole(item, role) {
    run(async () => {
      await api(`${base}/members/${item.id}`, { method: 'PATCH', body: { role } });
      notify(role === 'teacher' ? `${item.name}님을 선생님으로 지정했습니다.` : `${item.name}님을 학생으로 바꿨습니다.`);
    });
  }

  const { members, requests, invites } = overview;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const inviteState = item => {
    if (item.expiresAt && new Date(item.expiresAt) <= new Date()) return '만료됨';
    if (item.maxUses != null && item.uses >= item.maxUses) return '사용 완료';
    return null;
  };
  return (
    <div className="qb-people-stack">
      <Panel title="가입 요청">
        {requests.length ? requests.map(item => (
          <div className="qb-inline-row" key={item.userId}><span>{item.name} <small>{item.username} · 학생으로 참여</small></span>
            <div className="qb-actions">{['approved', 'rejected'].map(status => <button key={status} className={`qb-button small ${status === 'approved' ? 'primary' : ''}`} disabled={busy}
              onClick={() => run(async () => { await api(`${base}/requests/${item.userId}`, { method: 'PATCH', body: { status } }); notify(status === 'approved' ? '가입을 승인했습니다.' : '가입 요청을 반려했습니다.'); })}>
              {status === 'approved' ? '승인' : '반려'}</button>)}</div>
          </div>
        )) : loaded ? <p>대기 중인 가입 요청이 없습니다.</p> : pending}
      </Panel>
      <Panel title="구성원 초대">
        <div className="qb-segmented" role="group" aria-label="초대 방법">
          {[['link', '링크로 초대', Link2], ['account', '아이디로 초대', UserRoundCheck]].map(([mode, label, Icon]) => (
            <button key={mode} type="button" aria-pressed={inviteMode === mode} onClick={() => { setInviteMode(mode); setLastInvite(''); }}><Icon size={16} /> {label}</button>
          ))}
        </div>
        <p className="qb-hint">{inviteMode === 'link'
          ? '아이디를 몰라도 됩니다. 링크를 받은 사람이 로그인하거나 새로 가입하면 바로 이 클래스에 들어옵니다. 링크로 가입한 계정은 관리자 승인을 기다리지 않습니다.'
          : '이미 가입한 사람의 아이디로 초대를 보냅니다. 그 사람의 내 클래스 화면에 초대가 표시됩니다.'}</p>
        <form className="qb-form" onSubmit={invite} key={inviteMode}>
          <div className="qb-trio">
            <label>역할<select name="role"><option value="student">학생</option>{classroom.canAdminister && <option value="teacher">선생님</option>}</select></label>
            {inviteMode === 'link' ? <>
              <label>유효 기간<select name="expiresInHours" defaultValue="168"><option value="24">1일</option><option value="168">7일</option><option value="720">30일</option><option value="">만료 없음</option></select></label>
              <label>인원<select name="maxUses" defaultValue=""><option value="">제한 없음</option>{[1, 10, 30, 50, 100].map(count => <option key={count} value={count}>{count}명까지</option>)}</select></label>
            </> : <>
              <label>초대할 아이디<input name="username" required maxLength={32} autoComplete="off" spellCheck={false} autoCapitalize="none" /></label>
              <label>유효 기간<select name="expiresInHours" defaultValue="72"><option value="24">1일</option><option value="72">3일</option><option value="168">7일</option></select></label>
            </>}
          </div>
          <div><button className="qb-button primary" disabled={busy}>{inviteMode === 'account' ? <UserRoundCheck size={17} /> : <Link2 size={17} />}{inviteMode === 'account' ? '초대 보내기' : '초대 링크 만들기'}</button></div>
        </form>
        {lastInvite && <div className="qb-copy-row"><input readOnly value={lastInvite} aria-label="초대 링크" onFocus={event => event.target.select()} />
          <button className="qb-button" onClick={() => copyInvite(lastInvite)}><Copy size={16} /> 복사</button>
          {canShare && <button className="qb-button" onClick={() => shareInvite(lastInvite)}><Share2 size={16} /> 공유</button>}
        </div>}
        {!!invites.length && <details className="qb-invite-history" open={invites.some(item => !item.targetUsername && !inviteState(item))}><summary>발급한 초대 {invites.length}</summary>{invites.map(item => {
          const state = inviteState(item);
          const saved = !item.targetUsername && !state && links[item.id];
          return <div className="qb-inline-row" key={item.id}>
            <span>{item.targetUsername ? `${item.targetUsername} 계정` : '초대 링크'} · {roles[item.role]}{' '}
              <small>{item.maxUses == null ? `${item.uses}명 참여` : `${item.uses}/${item.maxUses}명`} · {item.expiresAt ? `${dateFormat.format(new Date(item.expiresAt))} 만료` : '만료 없음'}{state ? ` · ${state}` : ''}</small></span>
            <div className="qb-actions">
              {saved && <button className="qb-button small" onClick={() => copyInvite(saved)}><Copy size={14} /> 링크 복사</button>}
              <button className="qb-button small" disabled={busy} onClick={() => run(async () => {
                await api(`${base}/invites/${item.id}`, { method: 'DELETE' });
                if (links[item.id]) { const { [item.id]: _removed, ...rest } = links; rememberLinks(rest); }
                notify('초대를 취소했습니다.');
              })}>{state ? '삭제' : '초대 취소'}</button>
            </div>
          </div>;
        })}</details>}
      </Panel>
      <Panel title="구성원">
        {members.length ? <div className="qb-table-scroll"><table className="qb-table">
          <thead><tr><th scope="col">실명 / 아이디</th><th scope="col">역할</th><th scope="col">관리</th></tr></thead>
          <tbody>{members.map(item => <Fragment key={item.id}><tr data-open={confirm?.item.id === item.id || undefined}>
            <td><b>{item.name}</b><small>{item.username}{item.id === user.id ? ' · 나' : ''}</small></td><td>{roles[item.classRole]}</td>
            <td><div className="qb-actions">
              {classroom.canAdminister && item.classRole === 'student' && <button className="qb-button small" disabled={busy} onClick={() => changeRole(item, 'teacher')}>선생님으로 지정</button>}
              {classroom.canAdminister && item.classRole === 'teacher' && <button className="qb-button small" disabled={busy} onClick={() => changeRole(item, 'student')}>학생으로 변경</button>}
              {classroom.canAdminister && item.classRole === 'teacher' && item.status === 'active' && <button className="qb-button small" onClick={() => setConfirm({ item, action: 'transfer' })}>소유권 넘기기</button>}
              {item.classRole !== 'owner' && item.id !== user.id && (classroom.canAdminister || item.classRole === 'student') && <button className="qb-button small" onClick={() => setConfirm({ item, action: 'remove' })}>내보내기</button>}
            </div></td>
          </tr>
          {confirm?.item.id === item.id && <tr className="qb-row-panel"><td colSpan={3}><div className="qb-inline-row qb-inline-note">
            <span>{confirm.action === 'transfer' ? `${confirm.item.name}님에게 클래스 소유권을 넘길까요?` : `${confirm.item.name}님을 클래스에서 내보낼까요?`}</span>
            <div className="qb-actions"><button className="qb-button small primary" disabled={busy} onClick={() => run(async () => {
              const transfer = confirm.action === 'transfer';
              await api(`${base}/members/${confirm.item.id}`, { method: transfer ? 'PATCH' : 'DELETE', body: transfer ? { role: 'owner' } : undefined });
              notify(transfer ? '클래스 소유권을 넘겼습니다.' : '구성원을 내보냈습니다.');
              if (transfer) window.location.reload();
            })}>확인</button><button className="qb-button small" onClick={() => setConfirm(null)}>취소</button></div>
          </div></td></tr>}</Fragment>)}</tbody>
        </table></div> : loaded ? <p>구성원이 없습니다.</p> : pending}
      </Panel>
    </div>
  );
}

// For the class's owner and site administrators. The class's name, typed again, unlocks the button.
function DeleteClass({ classroom, api, notify, onDelete }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const matches = typed.trim() === classroom.name.trim();
  function close() {
    setOpen(false);
    setTyped('');
  }
  async function remove(event) {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    try {
      await api(`/api/classes/${classroom.id}`, { method: 'DELETE', body: { confirm: typed } });
      onDelete(classroom);
    } catch (error) {
      notify(error.message, 'error');
      setBusy(false);
    }
  }
  return <Panel title="클래스 삭제">
    <div className="qb-delete-class">
      <p>시험과 응시 기록, 학습 자료와 제출물, 카드 학습 기록, 구성원과 초대 링크까지 이 클래스의 모든 내용이 지워집니다. <b>삭제한 클래스는 되돌릴 수 없습니다.</b></p>
      {open ? <form className="qb-form qb-delete-class-confirm" onSubmit={remove} onKeyDown={event => { if (event.key === 'Escape' && !busy) close(); }}>
        <label><span>확인을 위해 클래스 이름 <b className="qb-delete-class-name">{classroom.name}</b>을(를) 입력하세요</span>
          <input value={typed} onChange={event => setTyped(event.target.value)} autoFocus autoComplete="off" spellCheck={false} disabled={busy} aria-describedby="qb-delete-class-help" />
        </label>
        <small id="qb-delete-class-help">{matches ? '이름이 맞습니다. 삭제 버튼을 누르면 바로 지워집니다.' : '이름이 정확히 같아야 삭제 버튼이 켜집니다.'}</small>
        <div className="qb-actions">
          <button type="button" className="qb-button" onClick={close} disabled={busy}>취소</button>
          <button className="qb-button qb-danger-button" disabled={!matches || busy}><Trash2 size={15} /> {busy ? '삭제하는 중…' : '클래스 영구 삭제'}</button>
        </div>
      </form> : <div><button type="button" className="qb-button qb-delete-class-open" onClick={() => setOpen(true)}><Trash2 size={15} /> 클래스 삭제…</button></div>}
    </div>
  </Panel>;
}

export function ClassSettings({ classroom, api, notify, onSave, onDelete }) {
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(classroom.name);
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const { class: item } = await api(`/api/classes/${classroom.id}`, { method: 'PATCH', body: Object.fromEntries(new FormData(event.currentTarget)) });
      onSave(item);
      notify(item.visibility === 'open' && classroom.visibility !== 'open'
        ? '클래스를 공개했습니다. 기다리던 가입 신청도 모두 참여시켰습니다.'
        : '클래스 설정을 저장했습니다.');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  return <div className="qb-people-stack">
    <Panel title="클래스 정보">
      <form className="qb-form qb-settings-form" onSubmit={submit}>
        <label>클래스 이름<input name="name" required defaultValue={classroom.name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
        <label>설명<textarea name="description" defaultValue={classroom.description} rows={3} maxLength={1000} /></label>
        <ClassThemeFields name={name} subject={classroom.subject} color={classroom.color} />
        <VisibilityField defaultValue={classroom.visibility} />
        <div><button className="qb-button primary" disabled={busy}>설정 저장</button></div>
      </form>
    </Panel>
    {classroom.role === 'owner' && <Panel title="클래스 나가기">
      <p className="qb-leave-hint">소유자는 바로 나갈 수 없습니다. <b>구성원</b>에서 다른 선생님에게 소유권을 넘기면 이 클래스에서 나갈 수 있습니다.</p>
    </Panel>}
    {classroom.canAdminister && onDelete && <DeleteClass classroom={classroom} api={api} notify={notify} onDelete={onDelete} />}
  </div>;
}
