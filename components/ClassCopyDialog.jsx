'use client';

import { useRef, useState } from 'react';
import { CopyPlus, X } from 'lucide-react';

export default function ClassCopyDialog({ material, route, api, notify }) {
  const dialog = useRef(null);
  const [classes, setClasses] = useState(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [copying, setCopying] = useState(false);

  async function open() {
    setClasses(null);
    setSelected('');
    setError('');
    dialog.current?.showModal();
    try {
      const { classes: available } = await api('/api/classes');
      setClasses(available.filter(item => item.id !== material.classId && item.canManage));
    } catch (failure) {
      setError(failure.message);
    }
  }

  async function copy(event) {
    event.preventDefault();
    const target = classes?.find(item => item.id === selected);
    if (!target || copying) return;
    setError('');
    setCopying(true);
    try {
      await api(route + '/duplicate', { method: 'POST', body: { destinationClassId: target.id } });
      dialog.current?.close();
      notify(`${target.name}에 복제본을 초안으로 만들었습니다.`);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setCopying(false);
    }
  }

  return <>
    <button className="qb-action" type="button" onClick={open}><CopyPlus size={16} /> 다른 클래스에 복제</button>
    <dialog ref={dialog} className="qb-keyboard-dialog" aria-labelledby="qb-copy-class-title" onCancel={event => { if (copying) event.preventDefault(); }}>
      <header><h2 id="qb-copy-class-title">다른 클래스에 복제</h2><button className="qb-icon-button" type="button" disabled={copying} aria-label="복제 창 닫기" onClick={() => dialog.current.close()}><X size={19} /></button></header>
      {!classes && !error && <p role="status">클래스를 불러오는 중입니다.</p>}
      {error && <p className="qb-error" role="alert">{error}</p>}
      {classes?.length === 0 && <p>복제할 수 있는 다른 클래스가 없습니다.</p>}
      {!!classes?.length && <form className="qb-form" onSubmit={copy}>
        <p>대상 클래스에 이 카드의 초안을 만듭니다.</p>
        <label>대상 클래스<select value={selected} onChange={event => setSelected(event.target.value)} required disabled={copying}>
          <option value="">클래스 선택</option>
          {classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button className="qb-button primary" disabled={copying || !selected}>{copying ? '복제 중…' : '초안 복제'}</button>
      </form>}
    </dialog>
  </>;
}
