'use client'

import { useEffect, useState } from 'react'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, BookOpen, CalendarDays, ClipboardList, Copy, Download, ImagePlus,
  FileText, KeyRound, Layers3, Link2, Megaphone, Pencil, Plus, Search, Trash2, Upload, Volume2, X,
} from 'lucide-react'
import FlashcardStudy, { CardImage, speakCard } from './FlashcardStudy'
import './materials.css'

const types = [
  { key: 'cards', label: '암기카드', Icon: Layers3 },
  { key: 'pdf', label: 'PDF 자료', Icon: FileText },
  { key: 'link', label: '링크 자료', Icon: Link2 },
  { key: 'passage', label: '지문 모음', Icon: BookOpen },
  { key: 'assignment', label: '과제', Icon: ClipboardList },
  { key: 'notice', label: '공지', Icon: Megaphone },
]

const typeDetails = Object.fromEntries(types.map((type) => [type.key, type]))
const blankCard = () => ({ id: globalThis.crypto.randomUUID(), front: '', back: '', frontImage: '', backImage: '', pronunciation: '' })
const formatDate = (value) => value ? new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
const formatBytes = (value) => value >= 1024 * 1024 ? (value / (1024 * 1024)).toFixed(1) + ' MB' : Math.max(1, Math.round(value / 1024)) + ' KB'
const maxCardImageSize = 365_000
const publishText = (published) => published ? '게시됨' : '초안'

function localDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function safeLink(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

function getDraft(type, material) {
  return {
    type,
    title: material?.title ?? '',
    description: material?.description ?? '',
    content: material?.content ?? '',
    url: material?.url ?? '',
    cards: material?.cards ?? [],
    dueAt: localDate(material?.dueAt),
    points: String(material?.points ?? 100),
    allowLate: Boolean(material?.allowLate),
  }
}

function Action({ children, strong, large, className, ...props }) {
  return <button type="button" className={['qb-action', strong && 'qb-primary', large && 'qb-action-large', className].filter(Boolean).join(' ')} {...props}>{children}</button>
}

function Empty({ icon: Icon = FileText, title, children }) {
  return (
    <div className="qb-empty">
      <Icon size={27} strokeWidth={1.5} aria-hidden="true" />
      <strong>{title}</strong>
      {children}
    </div>
  )
}

function CardImageEditor({ label, value, onChange, notify }) {
  const uploaded = value?.startsWith('data:image/')
  function readImage(file) {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) || file.size > maxCardImageSize) {
      notify('365KB 이하 PNG, JPEG, GIF 또는 WebP 이미지를 선택해 주세요.', 'error')
      return
    }
    const reader = new FileReader()
    reader.onload = () => onChange(String(reader.result))
    reader.onerror = () => notify('이미지 파일을 읽을 수 없습니다.', 'error')
    reader.readAsDataURL(file)
  }

  return (
    <div className="qb-card-image-editor">
      <label>{label} 이미지 URL<input className="qb-input" type="url" value={uploaded ? '' : value ?? ''} onChange={(event) => onChange(event.target.value)} placeholder="https://" /></label>
      <div className="qb-section-actions">
        <label className="qb-action qb-file-label"><ImagePlus size={16} /> {label} 이미지 업로드<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(event) => { readImage(event.target.files?.[0]); event.target.value = '' }} /></label>
        {value && <Action onClick={() => onChange('')} aria-label={label + ' 이미지 삭제'}><X size={15} /></Action>}
      </div>
      {value && <CardImage value={value} alt={label + ' 이미지 미리보기'} />}
    </div>
  )
}

function MaterialEditor({ material, type, route, api, notify, onSave, onClose }) {
  const [draft, setDraft] = useState(() => getDraft(type, material))
  const [expandedCard, setExpandedCard] = useState(null)
  const [file, setFile] = useState(null)
  const [importFile, setImportFile] = useState(null)
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(material)
  const details = typeDetails[type]
  const isCards = type === 'cards'
  const isAssignment = type === 'assignment'

  function field(name, value) {
    setDraft((current) => ({ ...current, [name]: value }))
  }

  function cardField(id, name, value) {
    setDraft((current) => ({
      ...current,
      cards: current.cards.map((card) => card.id === id ? { ...card, [name]: value } : card),
    }))
  }

  function moveCard(index, step) {
    const cards = [...draft.cards]
    const [item] = cards.splice(index, 1)
    cards.splice(index + step, 0, item)
    field('cards', cards)
  }

  async function save(event) {
    event.preventDefault()
    if (busy) return
    const payload = {
      type: draft.type,
      title: draft.title.trim(),
      description: draft.description,
      content: draft.content,
      url: draft.url.trim(),
    }
    if (isCards) payload.cards = draft.cards
    if (isAssignment) Object.assign(payload, {
      dueAt: draft.dueAt ? new Date(draft.dueAt).toISOString() : null,
      points: Number(draft.points),
      allowLate: draft.allowLate,
    })
    setBusy(true)
    try {
      const savedData = await api(saved ? route + '/' + saved.id : route, { method: saved ? 'PATCH' : 'POST', body: payload })
      let item = savedData.material
      setSaved(item)
      if (file) {
        const body = new FormData()
        body.append('file', file)
        item = (await api(route + '/' + item.id + '/upload', { method: 'POST', body })).material
        setSaved(item)
        setFile(null)
      }
      if (importFile || paste.trim()) {
        let body = { text: paste }
        if (importFile) {
          body = new FormData()
          body.append('file', importFile)
        }
        const data = await api(route + '/' + item.id + '/cards/import', { method: 'POST', body })
        item = data.material
        notify(data.imported + '개 카드를 가져왔습니다.')
      }
      onSave(item, '자료를 저장했습니다.')
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  function close() {
    onClose(saved !== material ? saved : null)
  }

  return (
    <section className="qb-material-detail">
      <div className="qb-section-actions">
        <Action onClick={close} disabled={busy}><ArrowLeft size={16} /> 자료 목록</Action>
      </div>
      <div className="qb-detail-heading">
        <div className={'qb-material-icon qb-icon-' + type}><details.Icon size={22} /></div>
        <div><span className="qb-detail-type">{details.label}</span><h2>{material ? '자료 편집' : '새 ' + details.label}</h2></div>
      </div>
      <form onSubmit={save} className="qb-editor">
        <div className="qb-form-panel">
          <label>제목<input className="qb-input" required maxLength={180} value={draft.title} onChange={(event) => field('title', event.target.value)} placeholder={type === 'cards' ? '예. 영어 1단원 핵심 어휘' : '자료 제목을 입력하세요'} /></label>
          <label>설명<textarea className="qb-input" rows={2} maxLength={4000} value={draft.description} onChange={(event) => field('description', event.target.value)} placeholder="자료 설명" /></label>
          {type === 'link' && <label>링크 주소<input className="qb-input" required type="url" value={draft.url} onChange={(event) => field('url', event.target.value)} placeholder="https://" /></label>}
          {type === 'pdf' && (
            <div className="qb-upload-box">
              <FileText size={21} />
              <div><strong>{file?.name || saved?.fileName || 'PDF 파일 첨부'}</strong><span>{file ? formatBytes(file.size) : 'PDF 형식'}</span></div>
              <label className="qb-action qb-file-label"><Upload size={16} /> 파일 선택<input type="file" accept=".pdf,application/pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
            </div>
          )}
          {['notice', 'passage', 'assignment', 'pdf', 'link'].includes(type) && (
            <label>{type === 'assignment' ? '과제 안내' : '본문'}<textarea className="qb-input" rows={8} value={draft.content} onChange={(event) => field('content', event.target.value)} placeholder={type === 'passage' ? '지문을 입력하세요' : '내용을 입력하세요'} /></label>
          )}
          {isAssignment && <div className="qb-field-row">
            <label>제출 마감<input className="qb-input" type="datetime-local" value={draft.dueAt} onChange={(event) => field('dueAt', event.target.value)} /></label>
            <label>배점<input className="qb-input" type="number" min="1" max="10000" required value={draft.points} onChange={(event) => field('points', event.target.value)} /></label>
            <label className="qb-check"><input type="checkbox" checked={draft.allowLate} onChange={(event) => field('allowLate', event.target.checked)} /> 지각 제출 허용</label>
          </div>}
        </div>
        {isCards && <>
          <div className="qb-form-panel">
            <div className="qb-panel-title"><h3>카드 <span>{draft.cards.length}개</span></h3><Action onClick={() => field('cards', [...draft.cards, blankCard()])}><Plus size={16} /> 카드 추가</Action></div>
            {draft.cards.map((card, index) => <div key={card.id} className="qb-card-editor-row">
              <div className="qb-card-editor-heading">
                <span>{index + 1}번 카드</span>
                <div className="qb-editor-controls">
                  <Action disabled={index === 0} onClick={() => moveCard(index, -1)} title="위로 이동" aria-label={index + 1 + '번 카드 위로 이동'}><ArrowUp size={15} /></Action>
                  <Action disabled={index === draft.cards.length - 1} onClick={() => moveCard(index, 1)} title="아래로 이동" aria-label={index + 1 + '번 카드 아래로 이동'}><ArrowDown size={15} /></Action>
                  <Action onClick={() => setExpandedCard(expandedCard === card.id ? null : card.id)} aria-expanded={expandedCard === card.id}>이미지 · 발음</Action>
                  <Action onClick={() => field('cards', draft.cards.filter((item) => item.id !== card.id))} title="카드 삭제" aria-label={index + 1 + '번 카드 삭제'}><Trash2 size={16} /></Action>
                </div>
              </div>
              <div className="qb-field-row">
                <label>앞면<textarea className="qb-input" required rows={2} value={card.front} onChange={(event) => cardField(card.id, 'front', event.target.value)} placeholder="단어 또는 질문" /></label>
                <label>뒷면<textarea className="qb-input" required rows={2} value={card.back} onChange={(event) => cardField(card.id, 'back', event.target.value)} placeholder="뜻 또는 답" /></label>
              </div>
              {expandedCard === card.id && <>
                <div className="qb-field-row">
                  <CardImageEditor label="앞면" value={card.frontImage} notify={notify} onChange={(value) => cardField(card.id, 'frontImage', value)} />
                  <CardImageEditor label="뒷면" value={card.backImage} notify={notify} onChange={(value) => cardField(card.id, 'backImage', value)} />
                </div>
                <label>읽을 텍스트<input className="qb-input" value={card.pronunciation ?? ''} onChange={(event) => cardField(card.id, 'pronunciation', event.target.value)} placeholder="비워두면 앞면을 읽습니다" /></label>
              </>}
            </div>)}
            {!draft.cards.length && <p className="qb-hint">직접 카드를 추가하거나 아래에서 여러 장을 가져올 수 있습니다.</p>}
          </div>
          <details className="qb-form-panel qb-import-panel">
            <summary>엑셀 · CSV에서 카드 가져오기</summary>
            <p className="qb-hint">첫 열에 앞면, 두 번째 열에 뒷면을 입력하세요. 파일 또는 붙여넣기 중 한 가지를 선택하세요.</p>
            <div className="qb-upload-box">
              <Upload size={20} />
              <div><strong>{importFile?.name ?? '카드 목록 파일'}</strong><span>CSV, TSV, XLSX 형식</span></div>
              <label className="qb-action qb-file-label">파일 선택<input type="file" accept=".csv,.tsv,.xlsx" key={importFile ? 'attached' : 'empty'} onChange={(event) => { setImportFile(event.target.files?.[0] ?? null); setPaste('') }} /></label>
              {importFile && <button type="button" className="qb-action" onClick={() => setImportFile(null)} aria-label="파일 선택 취소"><X size={15} /></button>}
            </div>
            <label>셀 범위 붙여넣기<textarea className="qb-input" rows={4} disabled={!!importFile} value={paste} onChange={(event) => setPaste(event.target.value)} placeholder={'question\t뜻\nanswer\t답'} /></label>
          </details>
        </>}
        <div className="qb-editor-footer">
          <Action disabled={busy} onClick={close}>취소</Action>
          <button className="qb-action qb-primary" type="submit" disabled={busy}>{busy ? '저장 중…' : '자료 저장'}</button>
        </div>
      </form>
    </section>
  )
}

function Assignment({ material, route, api, notify, manage }) {
  const [submissions, setSubmissions] = useState([])
  const [text, setText] = useState('')
  const [grades, setGrades] = useState({})
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const locked = material.dueAt && new Date(material.dueAt) < new Date() && !material.allowLate

  useEffect(() => {
    let active = true
    api(route + '/submissions').then((result) => {
      if (!active) return
      const data = result.submissions ?? []
      setSubmissions(data)
      if (!manage) setText(data[0]?.content ?? '')
      if (manage) setGrades(Object.fromEntries(data.map((item) => [item.studentId, { score: item.score ?? '', feedback: item.feedback ?? '' }])))
    }).catch((error) => { if (active) setLoadError(error.message) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [route, manage, api])

  async function submit(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const { submission } = await api(route + '/submissions', { method: 'POST', body: { content: text } })
      setSubmissions([submission])
      notify('과제를 제출했습니다.')
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  async function grade(event, studentId) {
    event.preventDefault()
    setSaving(true)
    try {
      const { submission } = await api(route + '/submissions/' + studentId, { method: 'PATCH', body: { ...grades[studentId], score: Number(grades[studentId].score) } })
      setSubmissions((current) => current.map((item) => item.studentId === studentId ? { ...item, ...submission } : item))
      notify('채점을 저장했습니다.')
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="qb-form-panel">
      <div className="qb-panel-title"><h3>{manage ? '학생 제출물' : '과제 제출'}</h3><span className="qb-detail-type">{material.points}점</span></div>
      {material.dueAt && <span className="qb-line-meta"><CalendarDays size={16} /> {formatDate(material.dueAt)} 마감 {material.allowLate && '· 지각 제출 가능'}</span>}
      {busy ? <p aria-live="polite">제출물을 불러오는 중…</p> : loadError ? <p role="alert">{loadError}</p> : manage ? (
        !submissions.length ? <p className="qb-hint">제출한 학생이 없습니다.</p> : submissions.map((item) => (
          <form className="qb-card-editor-row" key={item.studentId} onSubmit={(event) => grade(event, item.studentId)}>
            <div className="qb-panel-title"><strong>{item.name}</strong><span className="qb-detail-type">{formatDate(item.submittedAt)}</span></div>
            <p className="qb-material-text">{item.content}</p>
            <div className="qb-field-row">
              <label>점수<input className="qb-input" type="number" required min="0" max={material.points} value={grades[item.studentId]?.score ?? ''} onChange={(event) => setGrades((current) => ({ ...current, [item.studentId]: { ...current[item.studentId], score: event.target.value } }))} /></label>
              <label>피드백<input className="qb-input" value={grades[item.studentId]?.feedback ?? ''} onChange={(event) => setGrades((current) => ({ ...current, [item.studentId]: { ...current[item.studentId], feedback: event.target.value } }))} /></label>
              <button className="qb-action qb-primary" type="submit" disabled={saving}>채점 저장</button>
            </div>
          </form>
        ))
      ) : (
        <form className="qb-assignment-form" onSubmit={submit}>
          <label>내 답안<textarea className="qb-input" required rows={7} value={text} onChange={(event) => setText(event.target.value)} disabled={locked || !!submissions[0]?.gradedAt} /></label>
          {submissions[0]?.gradedAt && <p><strong>{submissions[0].score} / {material.points}점</strong> {submissions[0].feedback}</p>}
          {submissions[0]?.submittedAt && <span className="qb-detail-type">{formatDate(submissions[0].submittedAt)} 제출</span>}
          {!submissions[0]?.gradedAt && <button type="submit" className="qb-action qb-primary" disabled={locked || saving}>{locked ? '마감됨' : submissions.length ? '수정 제출' : '제출'}</button>}
        </form>
      )}
    </div>
  )
}

function Reports({ path, api }) {
  const [students, setStudents] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api(path).then((result) => {
      if (active) setStudents(result.students)
    }).catch((reason) => {
      if (active) setError(reason.message)
    })
    return () => { active = false }
  }, [path, api])
  return <div className="qb-form-panel">
    <div className="qb-panel-title"><h3>학생별 학습 현황</h3></div>
    {error ? <p role="alert">{error}</p> : !students ? <p aria-live="polite">현황 불러오는 중…</p> : !students.length ? <p className="qb-hint">클래스에 등록된 학생이 없습니다.</p> : (
      <div className="qb-table-scroll"><table className="qb-material-table">
        <thead><tr><th scope="col">학생</th><th scope="col">학습</th><th scope="col">숙달</th><th scope="col">복습 예정</th><th scope="col">마지막 활동</th></tr></thead>
        <tbody>{students.map((student) => <tr key={student.id}><th scope="row">{student.name} <span className="qb-detail-type">{student.username}</span></th><td>{student.reviewed} / {student.total}</td><td>{student.mastered}</td><td>{student.due}</td><td>{formatDate(student.lastReviewedAt)}</td></tr>)}</tbody>
      </table></div>
    )}
  </div>
}

function MaterialDetails({ material, route, api, notify, manage, onEdit, onClose, onSave, onDelete }) {
  const [busy, setBusy] = useState(false)
  const [studying, setStudying] = useState(false)
  const [progress, setProgress] = useState([])
  const [report, setReport] = useState(false)
  const type = typeDetails[material.type]
  const isCards = material.type === 'cards'
  const externalUrl = safeLink(material.url)
  const filePath = route + '/file'

  async function togglePublish() {
    setBusy(true)
    try {
      const result = await api(route + '/publish', { method: 'POST', body: { published: !material.published } })
      onSave(result.material, result.material.published ? '학생에게 자료를 게시했습니다.' : '자료를 초안으로 전환했습니다.')
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!window.confirm('이 자료를 삭제할까요?')) return
    setBusy(true)
    try {
      await api(route, { method: 'DELETE' })
      onDelete()
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function startStudy() {
    setBusy(true)
    try {
      if (!manage) setProgress((await api(route + '/progress')).progress)
      setStudying(true)
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function saveResult(cardId, mode, result) {
    const data = await api(route + '/progress', { method: 'POST', body: { cardId, mode, result } })
    setProgress((previous) => [...previous.filter((item) => item.cardId !== cardId), data.progress])
  }

  if (studying) return <FlashcardStudy material={material} progress={progress} saveResult={saveResult} notify={notify} preview={manage} onExit={() => setStudying(false)} />

  return (
    <section className="qb-material-detail">
      <div className="qb-detail-bar">
        <Action onClick={onClose} disabled={busy}><ArrowLeft size={16} /> 자료 목록</Action>
        {manage && <div className="qb-section-actions">
          <span className={material.published ? 'qb-small-tag qb-published' : 'qb-small-tag'}>{publishText(material.published)}</span>
          <Action onClick={onEdit} disabled={busy}><Pencil size={15} /> 편집</Action>
          <Action onClick={remove} disabled={busy} className="qb-danger" aria-label="자료 삭제"><Trash2 size={16} /></Action>
          <Action strong onClick={togglePublish} disabled={busy}>{material.published ? '게시 내리기' : '게시'}</Action>
        </div>}
      </div>
      <div className="qb-detail-heading">
        <div className={'qb-material-icon qb-icon-' + material.type}><type.Icon size={23} /></div>
        <div><span className="qb-detail-type">{type.label}</span><h2>{material.title}</h2>{material.description && <p>{material.description}</p>}</div>
      </div>
      {material.content && <div className="qb-form-panel"><p className="qb-material-text">{material.content}</p></div>}
      {material.type === 'link' && externalUrl && <a className="qb-action qb-primary" href={externalUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={16} /> 링크 열기</a>}
      {material.type === 'pdf' && (material.fileName ? <div className="qb-upload-box">
        <FileText size={21} /><div><strong>{material.fileName}</strong><span>{formatBytes(material.fileSize)}</span></div>
        <a className="qb-action" href={filePath} download={material.fileName}><Download size={16} /> 다운로드</a>
      </div> : <Empty title="첨부된 PDF가 없습니다." />)}
      {material.type === 'assignment' && <Assignment material={material} route={route} api={api} notify={notify} manage={manage} />}
      {isCards && <>
        <div className="qb-section-actions">
          <Action strong onClick={startStudy} disabled={busy || !material.cards?.length}><Layers3 size={17} /> {manage ? '학습 미리보기' : '학습 시작'}</Action>
          {manage && <Action onClick={() => setReport(!report)} aria-expanded={report}>{report ? '현황 닫기' : '학습 현황'}</Action>}
        </div>
        {report && <Reports path={route + '/report'} api={api} />}
        {manage && material.cards?.length > 0 && <div className="qb-form-panel">
          <div className="qb-panel-title"><h3>카드 목록 <span>{material.cards.length}개</span></h3></div>
          <div className="qb-cards-preview">
            {material.cards.map((card) => <div className="qb-cards-preview-row" key={card.id}>
              <span><CardImage value={card.frontImage} alt="앞면 이미지" />{card.front}</span>
              <span><CardImage value={card.backImage} alt="뒷면 이미지" />{card.back}</span>
              <Action onClick={() => speakCard(card, notify)} aria-label={card.front + ' 발음'}><Volume2 size={16} /></Action>
            </div>)}
          </div>
        </div>}
      </>}
    </section>
  )
}

export default function MaterialsWorkspace({ classroom, user, api, notify }) {
  return <MaterialsView key={classroom.id} classroom={classroom} user={user} api={api} notify={notify} />
}

function MaterialsView({ classroom, user, api, notify }) {
  const [materials, setMaterials] = useState(null)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState(null)
  const [editor, setEditor] = useState(null)
  const [showTypes, setShowTypes] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const route = '/api/classes/' + encodeURIComponent(classroom.id) + '/materials'
  const manage = !!classroom.canManage || user?.role === 'admin'

  useEffect(() => {
    let active = true
    api(route).then((result) => {
      if (!active) return
      setMaterials(result.materials)
      setError('')
    }).catch((reason) => {
      if (active) setError(reason.message)
    })
    return () => { active = false }
  }, [api, route, reload])

  async function open(material) {
    setLoading(true)
    try {
      const result = await api(route + '/' + material.id)
      setSelection(result.material)
    } catch (reason) {
      notify(reason.message, 'error')
    } finally {
      setLoading(false)
    }
  }

  function cache(material) {
    setMaterials((list) => {
      const previous = list ?? []
      return previous.some((item) => item.id === material.id)
        ? previous.map((item) => item.id === material.id ? material : item)
        : [material, ...previous]
    })
    setSelection(material)
  }

  function store(material, message) {
    cache(material)
    setEditor(null)
    notify(message)
  }

  function closeEditor(saved) {
    if (saved) cache(saved)
    setEditor(null)
  }

  if (editor) {
    return <div className="qb-materials"><MaterialEditor key={editor.material?.id ?? editor.type} material={editor.material} type={editor.type} route={route} api={api} notify={notify} onClose={closeEditor} onSave={store} /></div>
  }
  if (selection) return <div className="qb-materials"><MaterialDetails
    key={selection.id} material={selection} route={route + '/' + selection.id} api={api} notify={notify} manage={manage}
    onEdit={() => setEditor({ type: selection.type, material: selection })} onClose={() => setSelection(null)} onSave={store}
    onDelete={() => { setMaterials((list) => list.filter((item) => item.id !== selection.id)); setSelection(null); notify('자료를 삭제했습니다.') }}
  /></div>

  const visible = (materials ?? []).filter((material) => {
    if (filter !== 'all' && material.type !== filter) return false
    return (material.title + ' ' + (material.description ?? '')).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  })
  return (
    <section className="qb-materials" aria-label="클래스 학습 자료">
      <div className="qb-material-heading">
        <div><h2>학습 자료</h2><p>{classroom.name}의 암기카드, 과제와 수업 자료를 확인하세요.</p></div>
        {manage && <div className="qb-add-wrap">
          <Action strong large onClick={() => setShowTypes(!showTypes)} aria-expanded={showTypes}><Plus size={18} /> 새 자료</Action>
          {showTypes && <div className="qb-type-menu">
            {types.map(({ key, label, Icon }) => <button type="button" key={key} onClick={() => { setEditor({ type: key }); setShowTypes(false) }}><Icon size={18} /> {label}</button>)}
          </div>}
        </div>}
      </div>
      <div className="qb-material-toolbar">
        <div className="qb-material-filters" aria-label="자료 유형">
          <button className="qb-action" type="button" onClick={() => setFilter('all')} aria-pressed={filter === 'all'}>전체</button>
          {types.map(({ key, label }) => <button className="qb-action" key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key}>{label}</button>)}
        </div>
        <label className="qb-material-search"><Search size={17} /><span className="qb-visually-hidden">자료 검색</span><input type="search" placeholder="자료 검색" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      </div>
      {error ? (
        <Empty title="자료를 불러오지 못했습니다."><p role="alert">{error}</p><Action onClick={() => setReload(reload + 1)}>다시 시도</Action></Empty>
      ) : !materials ? <p className="qb-hint" aria-live="polite">자료를 불러오는 중…</p> : !visible.length ? (
        <Empty icon={Layers3} title={materials.length ? '조건에 맞는 자료가 없습니다.' : '등록된 자료가 없습니다.'}>
          {manage && !materials.length && <Action onClick={() => setShowTypes(true)}><Plus size={16} /> 첫 자료 만들기</Action>}
        </Empty>
      ) : (
        <div className="qb-material-grid">
          {visible.map((material) => {
            const { Icon, label } = typeDetails[material.type]
            return <button className="qb-material-tile" key={material.id} type="button" onClick={() => open(material)} disabled={loading}>
              <span className="qb-tile-top"><span className={'qb-material-icon qb-icon-' + material.type}><Icon size={21} /></span>{manage && <span className={'qb-small-tag' + (material.published ? ' qb-published' : '')}>{publishText(material.published)}</span>}</span>
              <span className="qb-tile-body"><span className="qb-detail-type">{label}{material.type === 'cards' && ' · ' + (material.cardCount ?? material.cards?.length ?? 0) + '개'}</span><strong>{material.title}</strong>{material.description && <span className="qb-tile-description">{material.description}</span>}</span>
              <span className="qb-tile-footer">{material.type === 'assignment' && material.dueAt ? formatDate(material.dueAt) + ' 마감' : formatDate(material.updatedAt ?? material.createdAt)} <ArrowRight size={17} /></span>
            </button>
          })}
        </div>
      )}
    </section>
  )
}

export function McpWorkspace({ api, notify }) {
  const [tokens, setTokens] = useState([])
  const [label, setLabel] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [endpoint, setEndpoint] = useState('https://qbank.milky.kr/api/mcp')

  useEffect(() => {
    let active = true
    setEndpoint(new URL('/api/mcp', window.location.origin).href)
    api('/api/mcp/tokens').then((data) => { if (active) setTokens(data.tokens) }).catch((reason) => { if (active) setError(reason.message) }).finally(() => { if (active) setIsLoading(false) })
    return () => { active = false }
  }, [api])

  const config = JSON.stringify({ mcpServers: { QuestionBank: { url: endpoint, headers: { Authorization: 'Bearer <발급한 토큰>' } } } }, null, 2)

  async function createToken(event) {
    event.preventDefault()
    setWorking(true)
    try {
      const data = await api('/api/mcp/tokens', { method: 'POST', body: { label } })
      setResult(data.token)
      setTokens((current) => [{ id: data.id, label: data.label, createdAt: data.createdAt }, ...current])
      setLabel('')
      setError('')
      notify('연결 토큰을 만들었습니다.')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setWorking(false)
    }
  }

  async function revoke(item) {
    if (!window.confirm(item.label + ' 토큰을 폐기할까요?')) return
    setWorking(true)
    try {
      await api('/api/mcp/tokens/' + item.id, { method: 'DELETE' })
      setTokens((current) => current.filter((token) => token.id !== item.id))
      setResult(null)
      notify('토큰을 폐기했습니다.')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setWorking(false)
    }
  }

  async function copy(value, confirmation) {
    try {
      await navigator.clipboard.writeText(value)
      notify(confirmation)
    } catch {
      notify('복사할 내용을 선택해 직접 복사해 주세요.')
    }
  }

  return (
    <section className="qb-materials qb-mcp" aria-label="MCP 연결">
      <div className="qb-form-panel">
        <div className="qb-panel-title"><h3>클라이언트 설정</h3><Action onClick={() => copy(config, '설정 예시를 복사했습니다.')}><Copy size={16} /> 설정 복사</Action></div>
        <p className="qb-hint">Streamable HTTP를 선택하고 아래 주소와 발급한 토큰을 입력하세요. 현재 계정에 허용된 클래스 권한이 적용됩니다.</p>
        <pre className="qb-mcp-config"><code>{config}</code></pre>
        <details className="qb-mcp-tools">
          <summary>지원하는 작업</summary>
          <dl>
            <dt>클래스</dt><dd>내 클래스 찾기</dd>
            <dt>시험</dt><dd>조회, 생성, 편집, 게시, 게시 내리기, 복제, 삭제</dd>
            <dt>학습 자료</dt><dd>조회, 생성, 편집, 게시, PDF 업로드, 카드 일괄 등록, 삭제</dd>
          </dl>
        </details>
      </div>
      <div className="qb-form-panel">
        <div className="qb-panel-title"><h3>연결 토큰</h3><KeyRound size={19} /></div>
        <form onSubmit={createToken} className="qb-mcp-form">
          <label>토큰 이름<input className="qb-input" required maxLength={80} autoComplete="off" placeholder="예. 수업 자료 편집" value={label} onChange={(event) => setLabel(event.target.value)} /></label>
          <button type="submit" className="qb-action qb-primary" disabled={working || isLoading}><Plus size={16} /> 토큰 발급</button>
        </form>
        {error && <p role="alert" className="qb-error">{error}</p>}
        {result && <div className="qb-mcp-secret">
          <label>새 토큰<input className="qb-input" value={result} readOnly onFocus={(event) => event.target.select()} /></label>
          <span>이 화면에서 한 번만 확인할 수 있습니다.</span>
          <div className="qb-section-actions"><Action onClick={() => copy(result, '토큰을 복사했습니다.')}><Copy size={16} /> 토큰 복사</Action><Action onClick={() => setResult(null)}>숨기기</Action></div>
        </div>}
        {isLoading ? <p aria-live="polite">토큰 목록 불러오는 중…</p> : !tokens.length ? <p className="qb-hint">발급한 토큰이 없습니다.</p> : (
          <div className="qb-table-scroll"><table className="qb-material-table">
            <thead><tr><th scope="col">이름</th><th scope="col">발급일</th><th scope="col">마지막 사용</th><th scope="col">관리</th></tr></thead>
            <tbody>{tokens.map((token) => <tr key={token.id}><th scope="row">{token.label}</th><td>{formatDate(token.createdAt)}</td><td>{formatDate(token.lastUsedAt)}</td><td><Action disabled={working} onClick={() => revoke(token)} className="qb-danger">폐기</Action></td></tr>)}</tbody>
          </table></div>
        )}
      </div>
    </section>
  )
}
