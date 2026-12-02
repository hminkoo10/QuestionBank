'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Link2, Plus, UserRoundCheck } from 'lucide-react';

const roles = { admin: '관리자', owner: '소유자', teacher: '선생님', student: '학생' };
const statuses = { active: '승인됨', pending: '승인 대기', rejected: '반려됨', disabled: '사용 중지' };
const dateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const blankAccount = () => ({ name: '', username: '', password: '', role: 'student' });

function Panel({ title, action, children }) {
  return <section className="qb-panel qb-people-panel"><header><h2>{title}</h2>{action}</header>{children}</section>;
}

function AccountRow({ account, onChange, onRemove, index }) {
  return (
    <fieldset className="qb-account-fields">
      <legend>새 계정 {index + 1}</legend>
      <label>실명<input required value={account.name} onChange={event => onChange('name', event.target.value)} maxLength={80} autoComplete="off" /></label>
      <label>아이디<input required value={account.username} onChange={event => onChange('username', event.target.value)} maxLength={32} autoComplete="off" /></label>
      <label>임시 비밀번호<input required value={account.password} onChange={event => onChange('password', event.target.value)} type="password" minLength={8} maxLength={128} autoComplete="new-password" /></label>
      <label>계정 유형<select value={account.role} onChange={event => onChange('role', event.target.value)}><option value="student">학생</option><option value="teacher">선생님</option></select></label>
      {onRemove && <button type="button" className="qb-link" onClick={onRemove}>행 삭제</button>}
    </fieldset>
  );
}

function ResetPassword({ item, onSave, onCancel, busy }) {
  return <form className="qb-form qb-reset" onSubmit={event => {
    event.preventDefault();
    onSave(new FormData(event.currentTarget).get('temporaryPassword'));
  }}>
    <label>{item.name}님의 새 임시 비밀번호<input autoComplete="new-password" name="temporaryPassword" required minLength={8} maxLength={128} type="password" /></label>
    <div className="qb-actions"><button className="qb-button primary" disabled={busy}>초기화</button><button type="button" className="qb-button" onClick={onCancel}>취소</button></div>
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

export function AccountPanel({ api, notify }) {
  const [users, setUsers] = useState(null);
  const [accounts, setAccounts] = useState([blankAccount()]);
  const [bulk, setBulk] = useState('');
  const [creating, setCreating] = useState(false);
  const [reset, setReset] = useState(null);
  const [deletion, setDeletion] = useState(null);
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

  async function save(event) {
    event.preventDefault();
    const lines = bulk.trim() ? bulk.trim().split(/\r?\n/) : [];
    const pasted = lines.map(line => {
      const [name, username, password, requestedRole] = line.split('\t');
      const role = { 학생: 'student', 선생님: 'teacher' }[requestedRole?.trim()] || requestedRole?.trim();
      return { name, username, password, role };
    });
    if (pasted.some(row => !row.name || !row.username || !row.password || !['student', 'teacher'].includes(row.role))) {
      notify('붙여넣은 각 줄에 실명, 아이디, 임시 비밀번호, 역할을 입력해 주세요.', 'error');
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

  const rows = users?.filter(user => filter === 'all' || user.status === filter);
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
          <label>스프레드시트에서 붙여넣기<textarea rows={3} value={bulk} onChange={event => setBulk(event.target.value)} placeholder="실명, 아이디, 임시 비밀번호, 역할 순서의 탭 구분 데이터" /></label>
          <p className="qb-hint">한 번에 100명까지 등록할 수 있습니다. 새 계정은 첫 로그인 때 비밀번호를 바꿉니다.</p>
          <div className="qb-actions"><button className="qb-button primary" disabled={busy} formNoValidate>계정 등록</button><button type="button" className="qb-button" onClick={() => { setCreating(false); setAccounts([blankAccount()]); setBulk(''); }}>취소</button></div>
        </form>
      </Panel>}
      <Panel title="계정 목록" action={!creating && <button className="qb-button primary" onClick={() => setCreating(true)}><Plus size={17} /> 계정 등록</button>}>
        <label className="qb-filter">계정 상태<select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">전체</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {rows?.length ? <div className="qb-table-scroll"><table className="qb-table">
          <thead><tr><th scope="col">실명 / 아이디</th><th scope="col">역할</th><th scope="col">상태</th><th scope="col">관리</th></tr></thead>
          <tbody>{rows.map(item => <Fragment key={item.id}><tr data-open={reset?.id === item.id || undefined}>
            <td><b>{item.name}</b><small>{item.username}</small></td><td>{roles[item.role]}</td><td><span className={`qb-status qb-status-${item.status}`}>{statuses[item.status]}</span></td>
            <td>{item.role !== 'admin' && <div className="qb-actions">
              {item.status !== 'active' && <button className="qb-button small" disabled={busy} onClick={() => change(item, { status: 'active' })}>{item.status === 'pending' ? '승인' : '사용 허용'}</button>}
              {item.status === 'pending' && <button className="qb-button small" disabled={busy} onClick={() => change(item, { status: 'rejected' })}>반려</button>}
              {item.status === 'active' && <><button className="qb-button small" disabled={busy} aria-expanded={reset?.id === item.id} onClick={() => setReset(reset?.id === item.id ? null : item)}>비밀번호 초기화</button><button className="qb-button small" disabled={busy} onClick={() => change(item, { status: 'disabled' })}>사용 중지</button></>}
              <button className="qb-button small" disabled={busy} onClick={() => setDeletion(item)}>계정 삭제</button>
            </div>}</td>
          </tr>
          {reset?.id === item.id && <tr className="qb-row-panel"><td colSpan={4}>
            <ResetPassword key={reset.id} item={reset} onSave={temporaryPassword => change(reset, { temporaryPassword })} onCancel={() => setReset(null)} busy={busy} />
          </td></tr>}</Fragment>)}</tbody>
        </table></div> : loadError ? <div className="qb-load-error" role="alert"><p>{loadError}</p><button className="qb-button small" onClick={load}>다시 시도</button></div>
          : <p role="status">{rows ? '해당하는 계정이 없습니다.' : '계정을 불러오는 중입니다.'}</p>}
        {deletion && <ConfirmAccountDeletion item={deletion} onDelete={() => remove(deletion)} onCancel={() => setDeletion(null)} busy={busy} />}
      </Panel>
    </div>
  );
}

export function ClassPeople({ classroom, user, api, notify }) {
  const [overview, setOverview] = useState({ members: [], requests: [], invites: [] });
  const [inviteMode, setInviteMode] = useState('account');
  const [lastInvite, setLastInvite] = useState('');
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
    const body = { ...data, expiresInHours: Number(data.expiresInHours), maxUses: Number(data.maxUses || 1) };
    run(async () => {
      const { invite } = await api(`${base}/invites`, { method: 'POST', body });
      setLastInvite(data.username ? '' : `${window.location.origin}/#invite=${encodeURIComponent(invite.token)}`);
      notify(data.username ? '계정에 초대를 보냈습니다.' : '초대 링크를 만들었습니다.');
    });
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(lastInvite);
      notify('초대 링크를 복사했습니다.');
    } catch {
      notify('링크를 선택해 복사해 주세요.', 'error');
    }
  }

  const { members, requests, invites } = overview;
  return (
    <div className="qb-people-stack">
      <Panel title="가입 요청">
        {requests.length ? requests.map(item => (
          <div className="qb-inline-row" key={item.userId}><span>{item.name} · {roles[item.role]} <small>{item.username}</small></span>
            <div className="qb-actions">{['approved', 'rejected'].map(status => <button key={status} className={`qb-button small ${status === 'approved' ? 'primary' : ''}`} disabled={busy}
              onClick={() => run(async () => { await api(`${base}/requests/${item.userId}`, { method: 'PATCH', body: { status } }); notify(status === 'approved' ? '가입을 승인했습니다.' : '가입 요청을 반려했습니다.'); })}>
              {status === 'approved' ? '승인' : '반려'}</button>)}</div>
          </div>
        )) : loaded ? <p>대기 중인 가입 요청이 없습니다.</p> : pending}
      </Panel>
      <Panel title="구성원 초대">
        <form className="qb-form" onSubmit={invite}>
          <div className="qb-trio">
            <label>초대 방법<select value={inviteMode} onChange={event => { setInviteMode(event.target.value); setLastInvite(''); }}><option value="account">계정 지정</option><option value="link">초대 링크</option></select></label>
            <label>역할<select name="role"><option value="student">학생</option>{classroom.canAdminister && <option value="teacher">선생님</option>}</select></label>
            <label>만료 시간<select name="expiresInHours"><option value="24">1일</option><option value="72">3일</option><option value="168">7일</option></select></label>
          </div>
          {inviteMode === 'account' ? <label>초대할 아이디<input name="username" required maxLength={32} /></label> : <label>최대 사용 횟수<input name="maxUses" required type="number" min="1" max="100" defaultValue="1" /></label>}
          <div><button className="qb-button primary" disabled={busy}>{inviteMode === 'account' ? <UserRoundCheck size={17} /> : <Link2 size={17} />}{inviteMode === 'account' ? '초대 보내기' : '초대 링크 만들기'}</button></div>
        </form>
        {lastInvite && <div className="qb-copy-row"><input readOnly value={lastInvite} aria-label="초대 링크" onFocus={event => event.target.select()} /><button className="qb-button" onClick={copyInvite}><Copy size={16} /> 복사</button></div>}
        {!!invites.length && <details className="qb-invite-history"><summary>발급한 초대</summary>{invites.map(item => <div className="qb-inline-row" key={item.id}>
          <span>{item.targetUsername || '초대 링크'} · {roles[item.role]} <small>{item.uses}/{item.maxUses}회 · {dateFormat.format(new Date(item.expiresAt))} 만료</small></span>
          <button className="qb-button small" disabled={busy} onClick={() => run(async () => { await api(`${base}/invites/${item.id}`, { method: 'DELETE' }); notify('초대를 취소했습니다.'); })}>초대 취소</button>
        </div>)}</details>}
      </Panel>
      <Panel title="구성원">
        {members.length ? <div className="qb-table-scroll"><table className="qb-table">
          <thead><tr><th scope="col">실명 / 아이디</th><th scope="col">역할</th><th scope="col">관리</th></tr></thead>
          <tbody>{members.map(item => <Fragment key={item.id}><tr data-open={confirm?.item.id === item.id || undefined}>
            <td><b>{item.name}</b><small>{item.username}{item.id === user.id ? ' · 나' : ''}</small></td><td>{roles[item.classRole]}</td>
            <td><div className="qb-actions">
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

export function ClassSettings({ classroom, api, notify, onSave }) {
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const { class: item } = await api(`/api/classes/${classroom.id}`, { method: 'PATCH', body: Object.fromEntries(new FormData(event.currentTarget)) });
      onSave(item);
      notify('클래스 설정을 저장했습니다.');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  return <Panel title="클래스 정보">
    <form className="qb-form qb-settings-form" onSubmit={submit}>
      <label>클래스 이름<input name="name" required defaultValue={classroom.name} maxLength={100} /></label>
      <label>설명<textarea name="description" defaultValue={classroom.description} rows={3} maxLength={1000} /></label>
      <label>공개 범위<select name="visibility" defaultValue={classroom.visibility}><option value="public">공개</option><option value="private">비공개</option></select></label>
      <div><button className="qb-button primary" disabled={busy}>설정 저장</button></div>
    </form>
  </Panel>;
}
