'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, ArrowUpRight, BookOpen, CalendarDays, ClipboardList, Copy, Download, ImagePlus,
  FileText, GripVertical, KeyRound, Layers3, Link2, Megaphone, Pencil, Plus, Radio, Search, Target, Trash2, Undo2, Upload, UserRound, X,
} from 'lucide-react'
import { cardRecords, parseCardText } from '../lib/card-text.js'
import { DATE_RANGE_MESSAGE, dateInputLimits, inDateRange } from '../lib/date-input.js'
import { useUnsavedWarning } from './workspaceNavigation.js'
import { readRoute, useHistoryNavigation, useStartingRoute, writeRoute } from './urlState.js'
import FlashcardStudy, { CardImage } from './FlashcardStudy'
import CardDeckSheet from './CardDeckSheet.jsx'
import ClassCopyDialog from "./ClassCopyDialog.jsx"
import CardLive from './CardLive.jsx'
import { clearLiveWish, wantsLive } from './liveIntent.js'
import { MaterialAiAssistant } from './AiAssistant.jsx'
import MotionSkeleton from './MotionSkeleton.jsx'
import ReorderList from './ReorderList.jsx'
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
const blankCard = () => ({ id: globalThis.crypto.randomUUID(), front: '', back: '', frontImage: '', backImage: '', pronunciation: '', example: '' })
const formatDate = (value) => value ? new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
const formatBytes = (value) => value >= 1024 * 1024 ? (value / (1024 * 1024)).toFixed(1) + ' MB' : Math.max(1, Math.round(value / 1024)) + ' KB'
const maxCardImageSize = 365_000
const cardLimit = 500
const leaveWarning = '저장하지 않은 변경사항이 있습니다. 편집을 끝낼까요?'
const searchText = (value) => value.normalize('NFKC').trim().toLocaleLowerCase()

function editingInput(target) {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]')
}

function pastedRows(text) {
  if (!text.trim()) return { rows: [] }
  if (text.length > 1_000_000) return { rows: [], error: '붙여넣을 내용은 100만 자 이하여야 합니다.' }
  try {
    const rows = cardRecords(parseCardText(text))
    if (!rows.length) return { rows, error: '가져올 카드가 없습니다.' }
    const incomplete = rows.findIndex(({ front, back }) => !front || !back)
    return incomplete < 0 ? { rows } : { rows: [], error: '가져올 ' + (incomplete + 1) + '번째 카드의 앞면과 뒷면을 입력해 주세요.' }
  } catch (error) {
    return { rows: [], error: error.message }
  }
}

function cardFromRow(record) {
  return { ...blankCard(), ...record }
}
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
    goalAmount: material?.studyGoal ? String(material.studyGoal.minMastered) : '',
    goalDueAt: localDate(material?.studyGoal?.dueAt),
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
  const [initial] = useState(() => getDraft(type, material))
  const [draft, setDraft] = useState(initial)
  const [expandedCard, setExpandedCard] = useState(null)
  const [cardQuery, setCardQuery] = useState('')
  const [focusCard, setFocusCard] = useState(null)
  const [removedCard, setRemovedCard] = useState(null)
  const [dragSource, setDragSource] = useState(null)
  const [dragTarget, setDragTarget] = useState(null)
  const editorRef = useRef(null)
  const searchRef = useRef(null)
  const bulkRef = useRef(null)
  const pasteRef = useRef(null)
  const draggedId = useRef(null)
  const [file, setFile] = useState(null)
  const [importFile, setImportFile] = useState(null)
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(material)
  const details = typeDetails[type]
  const isCards = type === 'cards'
  const isAssignment = type === 'assignment'
  const dirty = draft !== initial || !!file || !!importFile || !!paste.trim()
  const filter = searchText(cardQuery)
  const visibleCards = draft.cards.map((card, index) => ({ card, index })).filter(({ card }) =>
    !filter || searchText(card.front + ' ' + card.back).includes(filter)
  )
  const parsed = useMemo(() => pastedRows(paste), [paste])
  const pasteError = parsed.error || (draft.cards.length + parsed.rows.length > cardLimit ? '세트에는 카드를 500개까지 추가할 수 있습니다.' : '')
  useUnsavedWarning(leaveWarning, dirty || busy)

  useEffect(() => {
    if (focusCard) {
      editorRef.current?.querySelector('[data-card-id="' + focusCard + '"] textarea')?.focus()
      setFocusCard(null)
    }
  }, [focusCard])

  function field(name, value) {
    setDraft((current) => ({ ...current, [name]: value }))
  }

  function cardField(id, name, value) {
    setDraft((current) => ({
      ...current,
      cards: current.cards.map((card) => card.id === id ? { ...card, [name]: value } : card),
    }))
  }

  function moveCard(source, destination) {
    if (source === destination) return
    setDraft((current) => {
      const cards = [...current.cards]
      const from = cards.findIndex((item) => item.id === source)
      const to = cards.findIndex((item) => item.id === destination)
      if (from < 0 || to < 0) return current
      const [card] = cards.splice(from, 1)
      cards.splice(to, 0, card)
      return { ...current, cards }
    })
  }

  function appendCard(card = blankCard(), afterId) {
    if (draft.cards.length >= cardLimit) return
    setCardQuery('')
    setDraft((current) => {
      const cards = [...current.cards]
      const after = afterId ? cards.findIndex((item) => item.id === afterId) : cards.length - 1
      cards.splice(after + 1, 0, card)
      return { ...current, cards }
    })
    setFocusCard(card.id)
  }

  function removeCard(card, index) {
    field('cards', draft.cards.filter((item) => item.id !== card.id))
    setRemovedCard({ card, index })
  }

  function restoreCard() {
    if (draft.cards.length >= cardLimit) return
    const { card, index } = removedCard
    const cards = [...draft.cards]
    cards.splice(index, 0, card)
    field('cards', cards)
    setRemovedCard(null)
    setCardQuery('')
    setFocusCard(card.id)
  }

  function appendPaste() {
    if (pasteError || !parsed.rows.length) return
    const cards = parsed.rows.map(cardFromRow)
    field('cards', [...draft.cards, ...cards])
    setPaste('')
    setCardQuery('')
    setFocusCard(cards[0].id)
    notify(cards.length + '개 카드를 추가했습니다.')
  }

  function pasteGrid(event) {
    const text = event.clipboardData.getData('text/plain')
    if (!text.includes('\t') || !text.includes('\n') || importFile) return
    const candidate = pastedRows(text)
    if (candidate.error || candidate.rows.length < 2) return
    event.preventDefault()
    setPaste(text)
    if (bulkRef.current) bulkRef.current.open = true
    pasteRef.current?.focus()
  }

  function keyboard(event) {
    if (busy || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.altKey) {
      event.preventDefault()
      editorRef.current?.requestSubmit()
    } else if (isCards && event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyN') {
      event.preventDefault()
      appendCard()
    } else if (isCards && event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !editingInput(event.target)) {
      event.preventDefault()
      searchRef.current?.focus()
    } else if (!filter && event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      const active = event.target.closest('[data-card-id]')?.dataset.cardId
      const index = draft.cards.findIndex((card) => card.id === active)
      const destination = draft.cards[index + (event.key === 'ArrowUp' ? -1 : 1)]
      if (!active || !destination) return
      event.preventDefault()
      moveCard(active, destination.id)
      setFocusCard(active)
    }
  }

  function resetDrag() {
    draggedId.current = null
    setDragSource(null)
    setDragTarget(null)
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
    const badDate = [isAssignment && ['제출 마감', draft.dueAt], isCards && draft.goalAmount && ['목표 날짜', draft.goalDueAt]]
      .find((entry) => entry && entry[1] && !inDateRange(entry[1]))
    if (badDate) {
      notify(`${badDate[0]} ${DATE_RANGE_MESSAGE}`, 'error')
      return
    }
    if (isCards) {
      if (paste.trim() && pasteError) {
        notify(pasteError, 'error')
        return
      }
      const invalid = draft.cards.find((card) => !card.front.trim() || !card.back.trim())
      if (invalid) {
        setCardQuery('')
        setFocusCard(invalid.id)
        notify('모든 카드에 앞면과 뒷면을 입력해 주세요.', 'error')
        return
      }
      payload.cards = [...draft.cards, ...parsed.rows.map(cardFromRow)]
      payload.studyGoal = draft.goalAmount ? {
        minMastered: Number(draft.goalAmount),
        dueAt: draft.goalDueAt ? new Date(draft.goalDueAt).toISOString() : null,
      } : null
    }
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
      let imported = parsed.rows.length
      if (importFile) {
        const body = new FormData()
        body.append('file', importFile)
        const data = await api(route + '/' + item.id + '/cards/import', { method: 'POST', body })
        item = data.material
        imported += data.imported
      }
      onSave(item, imported ? imported + '개 카드를 가져와 자료를 저장했습니다.' : '자료를 저장했습니다.')
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  function close() {
    if (!dirty || window.confirm(leaveWarning)) onClose(saved !== material ? saved : null)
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
      <form onSubmit={save} onKeyDown={keyboard} ref={editorRef} className="qb-editor" aria-busy={busy}>
        <fieldset disabled={busy} className="qb-material-fields">
        <div className="qb-form-panel">
          <label>제목<input className="qb-input" required maxLength={180} autoFocus={!material} value={draft.title} onChange={(event) => field('title', event.target.value)} placeholder={type === 'cards' ? '예. 영어 1단원 핵심 어휘' : '자료 제목을 입력하세요'} /></label>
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
            <label>제출 마감<input className="qb-input" type="datetime-local" {...dateInputLimits} value={draft.dueAt} onChange={(event) => field('dueAt', event.target.value)} /></label>
            <label>배점<input className="qb-input" type="number" inputMode="decimal" min="0.01" max="10000" step="0.01" required value={draft.points} onChange={(event) => field('points', event.target.value)} /></label>
            <label className="qb-check"><input type="checkbox" checked={draft.allowLate} onChange={(event) => field('allowLate', event.target.checked)} /> 지각 제출 허용</label>
          </div>}
        </div>
        {isCards && <>
          <div className="qb-form-panel qb-card-authoring">
            <div className="qb-panel-title">
              <h3>카드 <span>{draft.cards.length}개</span></h3>
              <div className="qb-section-actions">
                <label className="qb-material-search"><Search size={16} /><span className="qb-visually-hidden">앞면과 뒷면 검색</span><input type="search" ref={searchRef} value={cardQuery} onChange={(event) => setCardQuery(event.target.value)} placeholder="카드 검색" aria-keyshortcuts="/" /></label>
                <Action onClick={() => appendCard()} disabled={draft.cards.length >= cardLimit} aria-keyshortcuts="Alt+N" title="카드 추가 (Alt+N)"><Plus size={16} /> 카드 추가</Action>
              </div>
            </div>
            {removedCard && <div className="qb-card-undo" role="status">
              <span>카드 1개를 삭제했습니다.</span>
              <Action onClick={restoreCard} disabled={draft.cards.length >= cardLimit}><Undo2 size={15} /> 되돌리기</Action>
            </div>}
            {visibleCards.map(({ card, index }) => <div
              key={card.id}
              data-card-id={card.id}
              className={'qb-card-editor-row' + (dragSource === card.id ? ' qb-card-drag-source' : '') + (dragTarget === card.id ? ' qb-card-drop-target' : '')}
              onDragOver={filter ? undefined : (event) => {
                if (!draggedId.current || draggedId.current === card.id) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setDragTarget((previous) => previous === card.id ? previous : card.id)
              }}
              onDrop={filter ? undefined : (event) => {
                if (!draggedId.current) return
                event.preventDefault()
                moveCard(draggedId.current, card.id)
                resetDrag()
              }}
            >
              <div className="qb-card-editor-heading">
                <span className="qb-card-editor-index">
                  {!filter && draft.cards.length > 1 && <span
                    className="qb-card-drag-handle"
                    draggable
                    title="드래그하여 카드 순서 바꾸기"
                    aria-hidden="true"
                    onDragStart={(event) => {
                      draggedId.current = card.id
                      setDragSource(card.id)
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', '')
                    }}
                    onDragEnd={resetDrag}
                  ><GripVertical size={16} /></span>}
                  {index + 1}번 카드
                </span>
                <div className="qb-editor-controls">
                  <Action disabled={!!filter || index === 0} onClick={() => moveCard(card.id, draft.cards[index - 1].id)} title="위로 이동 (Alt+↑)" aria-label={index + 1 + '번 카드 위로 이동'} aria-keyshortcuts="Alt+ArrowUp"><ArrowUp size={15} /></Action>
                  <Action disabled={!!filter || index === draft.cards.length - 1} onClick={() => moveCard(card.id, draft.cards[index + 1].id)} title="아래로 이동 (Alt+↓)" aria-label={index + 1 + '번 카드 아래로 이동'} aria-keyshortcuts="Alt+ArrowDown"><ArrowDown size={15} /></Action>
                  <Action disabled={draft.cards.length >= cardLimit} onClick={() => appendCard({ ...card, id: blankCard().id }, card.id)} title="카드 복제" aria-label={index + 1 + '번 카드 복제'}><Copy size={15} /></Action>
                  <Action onClick={() => setExpandedCard(expandedCard === card.id ? null : card.id)} aria-expanded={expandedCard === card.id}>예문 · 이미지 · 발음</Action>
                  <Action onClick={() => removeCard(card, index)} title="카드 삭제" aria-label={index + 1 + '번 카드 삭제'}><Trash2 size={16} /></Action>
                </div>
              </div>
              <div className="qb-field-row">
                <label>앞면<textarea className="qb-input" required rows={2} maxLength={2000} value={card.front} onPaste={pasteGrid} onChange={(event) => cardField(card.id, 'front', event.target.value)} placeholder="단어 또는 질문" /></label>
                <label>뒷면<textarea className="qb-input" required rows={2} maxLength={4000} value={card.back} onChange={(event) => cardField(card.id, 'back', event.target.value)} placeholder="뜻 또는 답" /></label>
              </div>
              {expandedCard === card.id && <>
                <div className="qb-field-row">
                  <CardImageEditor label="앞면" value={card.frontImage} notify={notify} onChange={(value) => cardField(card.id, 'frontImage', value)} />
                  <CardImageEditor label="뒷면" value={card.backImage} notify={notify} onChange={(value) => cardField(card.id, 'backImage', value)} />
                </div>
                <label>읽을 텍스트<input className="qb-input" value={card.pronunciation ?? ''} onChange={(event) => cardField(card.id, 'pronunciation', event.target.value)} placeholder="비워두면 앞면을 읽습니다" /></label>
              </>}
              {(expandedCard === card.id || card.example) && <label className="qb-card-example">예문<textarea className="qb-input" rows={1} maxLength={2000} value={card.example ?? ''} onChange={(event) => cardField(card.id, 'example', event.target.value)} placeholder="앞면 단어가 들어간 문장 · 예문 제시 학습에서 단어를 빈칸으로 보여 줍니다" /></label>}
            </div>)}
            {!visibleCards.length && <p className="qb-hint">{filter ? '검색어와 일치하는 카드가 없습니다.' : '카드를 직접 추가하거나 엑셀에서 가져오세요.'}</p>}
          </div>
          <details className="qb-form-panel qb-import-panel" ref={bulkRef}>
            <summary>엑셀 · CSV에서 카드 가져오기</summary>
            <p className="qb-hint">첫 열은 앞면, 둘째 열은 뒷면입니다. 첫 행에 <b>앞면 · 뒷면 · 예문 · 발음</b>처럼 열 이름을 적으면 순서와 상관없이 가져옵니다.</p>
            <div className="qb-upload-box">
              <Upload size={20} />
              <div><strong>{importFile?.name ?? '카드 목록 파일'}</strong><span>CSV, TSV, XLSX 형식</span></div>
              <label className="qb-action qb-file-label">파일 선택<input type="file" accept=".csv,.tsv,.xlsx" key={importFile ? 'attached' : 'empty'} onChange={(event) => { setImportFile(event.target.files?.[0] ?? null); setPaste('') }} /></label>
              {importFile && <button type="button" className="qb-action" onClick={() => setImportFile(null)} aria-label="파일 선택 취소"><X size={15} /></button>}
            </div>
            <label>셀 범위 붙여넣기<textarea className="qb-input" ref={pasteRef} rows={4} disabled={!!importFile} value={paste} onChange={(event) => setPaste(event.target.value)} placeholder={'question\t뜻\nanswer\t답'} /></label>
            {pasteError && <p className="qb-error" role="status">{pasteError}</p>}
            {!!parsed.rows.length && !pasteError && <div className="qb-paste-preview">
              <div><strong>{parsed.rows.length}개 카드</strong> <span>{parsed.rows.slice(0, 3).map(({ front }) => front).join(' · ')}</span></div>
              <Action onClick={appendPaste}><Plus size={16} /> 편집에 추가</Action>
            </div>}
            {importFile && <p className="qb-hint qb-file-import-hint">자료를 저장할 때 파일의 카드를 가져옵니다.</p>}
          </details>
          <div className="qb-form-panel qb-card-goal">
            <div className="qb-panel-title"><h3><Target size={17} /> 학습 목표</h3></div>
            <div className="qb-field-row">
              <label>숙달할 카드 수<input className="qb-input" type="number" min={1} max={cardLimit} value={draft.goalAmount} onChange={(event) => field('goalAmount', event.target.value)} placeholder="선택 사항" /></label>
              <label>목표 날짜<input className="qb-input" type="datetime-local" {...dateInputLimits} disabled={!draft.goalAmount} value={draft.goalDueAt} onChange={(event) => field('goalDueAt', event.target.value)} /></label>
            </div>
            {Number(draft.goalAmount) > draft.cards.length + parsed.rows.length && !importFile && <p className="qb-hint">현재 카드 수보다 목표가 높습니다. 게시하기 전에 카드를 더 추가할 수 있어요.</p>}
          </div>
        </>}
        </fieldset>
        <div className="qb-editor-footer qb-material-editor-footer">
          <span className="qb-hint"><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Enter</kbd> 저장</span>
          <Action disabled={busy} onClick={close}>취소</Action>
          <button className="qb-action qb-primary" type="submit" aria-keyshortcuts="Control+Enter Meta+Enter" disabled={busy}>{busy ? '저장 중…' : '자료 저장'}</button>
        </div>
      </form>
    </section>
  )
}

// Students hand in their answer here. Teachers grade students' submissions and may also
// write and hand in their own answer; it is kept apart from the students' work.
function Assignment({ material, route, api, notify, manage, user }) {
  const [submissions, setSubmissions] = useState([])
  const [text, setText] = useState('')
  const [grades, setGrades] = useState({})
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const locked = material.dueAt && new Date(material.dueAt) < new Date() && !material.allowLate
  const own = submissions.find((item) => item.studentId === user?.id)
  const students = submissions.filter((item) => item.studentId !== user?.id)
  const dirty = !busy && text !== (own?.content ?? '')
  useUnsavedWarning('제출하지 않은 과제 답안이 있습니다. 나갈까요?', dirty)

  useEffect(() => {
    let active = true
    api(route + '/submissions').then((result) => {
      if (!active) return
      const data = result.submissions ?? []
      setSubmissions(data)
      setText(data.find((item) => item.studentId === user?.id)?.content ?? '')
      if (manage) setGrades(Object.fromEntries(data.map((item) => [item.studentId, { score: item.score ?? '', feedback: item.feedback ?? '' }])))
    }).catch((error) => { if (active) setLoadError(error.message) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [route, manage, api, user?.id])

  async function submit(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const { submission } = await api(route + '/submissions', { method: 'POST', body: { content: text } })
      setSubmissions((current) => [submission, ...current.filter((item) => item.studentId !== submission.studentId)])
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

  const status = busy ? <p aria-live="polite">제출물을 불러오는 중…</p> : loadError ? <p role="alert">{loadError}</p> : null
  const answerForm = (
    <form className="qb-assignment-form" onSubmit={submit}>
      <label>내 답안<textarea className="qb-input" required rows={7} value={text} onChange={(event) => setText(event.target.value)} disabled={locked || !!own?.gradedAt} /></label>
      <span className="qb-assignment-count" aria-live="polite">{text.length.toLocaleString('ko-KR')}자{dirty && own && !own.gradedAt ? ' · 고친 내용은 아직 제출되지 않았습니다' : ''}</span>
      {own?.gradedAt && <p><strong>{own.score} / {material.points}점</strong> {own.feedback}</p>}
      {own?.submittedAt && <span className="qb-detail-type">{formatDate(own.submittedAt)} 제출</span>}
      {!own?.gradedAt && <button type="submit" className="qb-action qb-primary" disabled={locked || saving}>{locked ? '마감됨' : own ? '수정 제출' : '제출'}</button>}
    </form>
  )
  const deadline = material.dueAt && <span className="qb-line-meta"><CalendarDays size={16} /> {formatDate(material.dueAt)} 마감 {material.allowLate && '· 지각 제출 가능'}</span>

  if (!manage) return (
    <div className="qb-form-panel">
      <div className="qb-panel-title"><h3>과제 제출</h3><span className="qb-detail-type">{material.points}점</span></div>
      {deadline}
      {status ?? answerForm}
    </div>
  )
  return <>
    <div className="qb-form-panel">
      <div className="qb-panel-title"><h3>학생 제출물</h3><span className="qb-detail-type">{material.points}점</span></div>
      {deadline}
      {status ?? (!students.length ? <p className="qb-hint">제출한 학생이 없습니다.</p> : students.map((item) => (
        <form className="qb-card-editor-row" key={item.studentId} onSubmit={(event) => grade(event, item.studentId)}>
          <div className="qb-panel-title"><strong>{item.name}</strong><span className="qb-detail-type">{formatDate(item.submittedAt)}</span></div>
          <p className="qb-material-text">{item.content}</p>
          <div className="qb-field-row">
            <label>점수<input className="qb-input" type="number" inputMode="decimal" required min="0" max={material.points} step="0.01" value={grades[item.studentId]?.score ?? ''} onChange={(event) => setGrades((current) => ({ ...current, [item.studentId]: { ...current[item.studentId], score: event.target.value } }))} /></label>
            <label>피드백<input className="qb-input" value={grades[item.studentId]?.feedback ?? ''} onChange={(event) => setGrades((current) => ({ ...current, [item.studentId]: { ...current[item.studentId], feedback: event.target.value } }))} /></label>
            <button className="qb-action qb-primary" type="submit" disabled={saving}>채점 저장</button>
          </div>
        </form>
      )))}
    </div>
    {material.published && !status && <div className="qb-form-panel">
      <div className="qb-panel-title"><h3>직접 풀어 보기</h3></div>
      <p className="qb-hint">선생님도 학생처럼 답안을 제출할 수 있습니다. 선생님의 답안은 학생 제출 현황에 포함되지 않습니다.</p>
      {answerForm}
    </div>}
  </>
}

function Reports({ path, api, goal }) {
  const [students, setStudents] = useState(null)
  const [query, setQuery] = useState('')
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

  const visible = students?.filter((student) => searchText(student.name + ' ' + student.username).includes(searchText(query)))
  const goalStatus = (student) => student.goalMet ? '달성' : '진행 중'
  const families = [['memorize', '암기'], ['recall', '리콜'], ['spell', '스펠']]
  const percent = (student, family) => student.total ? Math.round(100 * (student.modes?.[family] ?? 0) / student.total) : 0

  function downloadReport() {
    const fields = ['학생', '아이디', '학습', '전체', '숙달', '암기 %', '리콜 %', '스펠 %', '복습 예정', '마지막 활동']
    if (goal) fields.push('목표 상태')
    const rows = students.map((student) => {
      const row = [student.name, student.username, student.reviewed, student.total, student.mastered,
        ...families.map(([family]) => percent(student, family)), student.due, student.lastReviewedAt ?? '']
      if (goal) row.push(goalStatus(student))
      return row
    })
    function cell(value) {
      const text = String(value)
      const escaped = /^[=+@\-\t\r]/.test(text.trimStart()) ? "'" + text : text
      return '"' + escaped.replaceAll('"', '""') + '"'
    }
    const csv = [fields, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = '암기카드 학습 현황.csv'
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <div className="qb-form-panel">
    <div className="qb-panel-title qb-report-heading">
      <h3>학생별 학습 현황</h3>
      {!!students?.length && <div className="qb-section-actions">
        <label className="qb-material-search"><Search size={16} /><span className="qb-visually-hidden">학생 검색</span><input type="search" placeholder="학생 검색" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <Action onClick={downloadReport}><Download size={16} /> CSV 내보내기</Action>
      </div>}
    </div>
    {error ? <p role="alert">{error}</p> : !students ? <p aria-live="polite">현황 불러오는 중…</p> : !visible.length ? <p className="qb-hint">{query && students.length ? '검색어와 일치하는 학생이 없습니다.' : '클래스에 등록된 학생이 없습니다.'}</p> : (
      <div className="qb-table-scroll"><table className="qb-material-table">
        <thead><tr><th scope="col">학생</th><th scope="col">학습</th><th scope="col">숙달</th>{families.map(([family, label]) => <th scope="col" key={family}>{label}</th>)}<th scope="col">복습 예정</th>{goal && <th scope="col">목표</th>}<th scope="col">마지막 활동</th></tr></thead>
        <tbody>{visible.map((student) => <tr key={student.id}>
          <th scope="row">{student.name} <span className="qb-detail-type">{student.username}</span></th>
          <td>{student.reviewed} / {student.total}</td>
          <td>{student.mastered}</td>
          {families.map(([family]) => <td key={family}><span className="qb-report-meter" style={{ '--qb-share': percent(student, family) / 100 }}>{percent(student, family)}%</span></td>)}
          <td>{student.due}</td>
          {goal && <td><span className={'qb-small-tag' + (student.goalMet ? ' qb-published' : '')}>{goalStatus(student)} · {student.mastered} / {goal.minMastered}</span></td>}
          <td>{formatDate(student.lastReviewedAt)}</td>
        </tr>)}</tbody>
      </table></div>
    )}
  </div>
}

function MaterialDetails({ material, route, api, notify, manage, user, onEdit, onClose, onSave, onDuplicate, onDelete }) {
  const [busy, setBusy] = useState(false)
  const [studyIds, setStudyIds] = useState(null)
  const type = typeDetails[material.type]
  const isCards = material.type === 'cards'
  const [study, setStudy] = useState({ progress: [], modes: [], loading: isCards })
  const [favoritesVersion, setFavoritesVersion] = useState(0)
  const [report, setReport] = useState(false)
  const [live, setLive] = useState(() => wantsLive(material.id))
  useEffect(clearLiveWish, [])
  const externalUrl = safeLink(material.url)
  const filePath = route + '/file'

  // The viewer's own progress drives the deck page itself (stages, completion rates, due cards).
  // Teachers study their decks like students; their records stay out of the class report.
  useEffect(() => {
    if (!isCards) return
    let active = true
    api(route + '/progress').then((data) => {
      if (active) setStudy({ progress: data.progress, modes: data.modes ?? [], loading: false })
    }).catch((error) => {
      if (!active) return
      setStudy((previous) => ({ ...previous, loading: false }))
      notify(error.message, 'error')
    })
    return () => { active = false }
  }, [api, isCards, notify, route])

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

  async function duplicate() {
    setBusy(true)
    try {
      const data = await api(route + '/duplicate', { method: 'POST' })
      onDuplicate(data.material)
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

  // The word list dialog hands over the cards it shows or that were ticked; the deck page
  // then offers them as its own "고른 카드" scope.
  function chooseCards(cardIds) {
    const whole = Array.isArray(cardIds) && cardIds.length === (material.cards?.length ?? 0)
    setStudyIds(Array.isArray(cardIds) && cardIds.length && !whole ? cardIds : null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    return true
  }

  // The AI helper's [[즐겨찾기:…]] button: stars the cards it names.
  async function favoriteCards(cardIds) {
    try {
      await Promise.all(cardIds.map((id) => api(route + '/favorites/' + encodeURIComponent(id), { method: 'PUT', body: { starred: true } })))
    } finally {
      setFavoritesVersion((value) => value + 1)
    }
    notify(`즐겨찾기에 ${cardIds.length}장을 담았어요.`)
  }

  // `round` is the 회차 of 암기, 리콜 or 스펠 the answer belongs to; the other modes leave it out.
  async function saveResult(cardId, mode, result, round) {
    const data = await api(route + '/progress', { method: 'POST', body: { cardId, mode, result, ...(round ? { round } : {}) } })
    setStudy((previous) => ({
      ...previous,
      progress: [...previous.progress.filter((item) => item.cardId !== cardId), data.progress],
      modes: data.mode ? [...previous.modes.filter((item) => item.cardId !== cardId || item.mode !== data.mode.mode), data.mode] : previous.modes,
    }))
  }

  // 처음부터 for one study family (암기, 리콜 or 스펠): the given cards' rows of it are dropped,
  // so their passes start over at 1회차.
  async function resetStudy(family, cardIds) {
    await api(route + '/progress/reset', { method: 'POST', body: { family, cardIds } })
    const reset = new Set(cardIds)
    setStudy((previous) => ({
      ...previous,
      modes: previous.modes.filter((item) => item.mode !== family || !reset.has(item.cardId)),
    }))
  }

  if (live) return <CardLive material={material} route={route} api={api} manage={manage} user={user} notify={notify} onExit={() => setLive(false)}
    onStudy={(cardIds) => {
      setLive(false)
      chooseCards(cardIds)
      notify(`틀린 단어 ${cardIds.length}개를 골랐어요. 학습 방법을 눌러 시작하세요.`)
    }} />

  const detailBar = <div className="qb-detail-bar">
    <Action onClick={onClose} disabled={busy}><ArrowLeft size={16} /> 자료 목록</Action>
    {manage && <div className="qb-section-actions">
      <span className={material.published ? 'qb-small-tag qb-published' : 'qb-small-tag'}>{publishText(material.published)}</span>
      <Action onClick={onEdit} disabled={busy}><Pencil size={15} /> 편집</Action>
      <Action onClick={duplicate} disabled={busy}><Copy size={15} /> 복제</Action>
      <Action onClick={remove} disabled={busy} className="qb-danger" aria-label="자료 삭제"><Trash2 size={16} /></Action>
      <Action strong onClick={togglePublish} disabled={busy}>{material.published ? '게시 내리기' : '게시'}</Action>
    </div>}
  </div>
  const heading = <div className="qb-detail-heading">
    <div className={'qb-material-icon qb-icon-' + material.type}><type.Icon size={23} /></div>
    <div><span className="qb-detail-type">{type.label}{isCards && ' · ' + (material.cards?.length ?? 0) + '개'}</span><h2>{material.title}</h2>{material.description && <p>{material.description}</p>}
      {peopleText(material) && <span className="qb-line-meta qb-material-people"><UserRound size={14} aria-hidden="true" /> {peopleText(material)}{material.published && material.publishedAt ? ' · ' + formatDate(material.publishedAt) : ''}</span>}</div>
  </div>

  if (isCards) {
    return <div className="qb-material-detail qb-deck-detail">
      <FlashcardStudy
        material={material} progress={study.progress} modes={study.modes} loading={study.loading}
        saveResult={saveResult} resetStudy={resetStudy} notify={notify} route={route} api={api}
        selectedIds={studyIds} favoritesVersion={favoritesVersion} storageKey={user?.id ? `qbank-study-v1:${user.id}:${material.id}` : null}
        header={<>
          {detailBar}
          {heading}
          <div className="qb-section-actions qb-deck-actions">
            {material.published && <Action onClick={() => setLive(true)} disabled={busy || material.cards?.length < 2}>
              <Radio size={16} /> 라이브 퀴즈
            </Action>}
            <CardDeckSheet material={material} route={route} api={api} notify={notify} onStudy={chooseCards}
              onFavoriteChange={() => setFavoritesVersion((value) => value + 1)} />
            {manage && <ClassCopyDialog material={material} route={route} api={api} notify={notify} />}
            {manage && <Action onClick={() => setReport(!report)} aria-expanded={report}><Target size={15} /> {report ? '현황 닫기' : '학습 현황'}</Action>}
            <MaterialAiAssistant material={material} route={route} onStudyCards={chooseCards} onFavoriteCards={favoriteCards} />
          </div>
        </>}
        footer={report && <Reports path={route + '/report'} api={api} goal={material.studyGoal} />}
      />
    </div>
  }

  return (
    <section className="qb-material-detail">
      {detailBar}
      {heading}
      <MaterialAiAssistant material={material} route={route} />
      {material.content && <div className="qb-form-panel"><p className="qb-material-text" data-type={material.type}>{material.content}</p></div>}
      {material.type === 'link' && externalUrl && <a className="qb-action qb-primary" href={externalUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={16} /> 링크 열기</a>}
      {material.type === 'pdf' && (material.fileName ? <div className="qb-upload-box">
        <FileText size={21} /><div><strong>{material.fileName}</strong><span>{formatBytes(material.fileSize)}</span></div>
        <a className="qb-action" href={filePath} download={material.fileName}><Download size={16} /> 다운로드</a>
      </div> : <Empty title="첨부된 PDF가 없습니다." />)}
      {material.type === 'assignment' && <Assignment material={material} route={route} api={api} notify={notify} manage={manage} user={user} />}
    </section>
  )
}

export default function MaterialsWorkspace({ classroom, user, api, notify }) {
  return <MaterialsView key={classroom.id} classroom={classroom} user={user} api={api} notify={notify} />
}

// The learner's own state for a tile: whether an assignment still needs submitting,
// and whether a deck has been started or fully mastered.
function LearnerTag({ material }) {
  const progress = material.progress
  if (material.type === 'assignment') {
    if (progress?.graded) return <span className="qb-small-tag qb-published">채점 완료 · {progress.score}/{material.points}점</span>
    if (progress?.submittedAt) return <span className="qb-small-tag qb-published">제출 완료</span>
    const overdue = material.dueAt && new Date(material.dueAt) < new Date()
    return <span className={'qb-small-tag ' + (overdue ? 'qb-tag-overdue' : 'qb-tag-todo')}>{overdue ? '마감 지남' : '미제출'}</span>
  }
  if (material.type === 'cards' && progress && material.cardCount) {
    if (progress.mastered >= material.cardCount) return <span className="qb-small-tag qb-published">모두 숙달</span>
    if (!progress.reviewed) return <span className="qb-small-tag qb-tag-todo">학습 전</span>
  }
  return null
}

function TileMeter({ value, total, children }) {
  if (!total) return null
  return <span className="qb-tile-progress">
    <span className="qb-tile-meter" aria-hidden="true"><span style={{ width: `${Math.round(100 * Math.min(value, total) / total)}%` }} /></span>
    <span>{children}</span>
  </span>
}

function TileProgress({ material, manage, studentCount }) {
  const progress = material.progress
  if (!manage && material.type === 'cards') {
    const total = material.cardCount ?? 0
    const goal = material.studyGoal?.minMastered
    return <TileMeter value={progress?.mastered ?? 0} total={total}>숙달 {Math.min(progress?.mastered ?? 0, total)}/{total}{goal ? ` · 목표 ${goal}개` : ''}</TileMeter>
  }
  if (manage && material.type === 'assignment' && material.published) {
    const submitted = progress?.submitted ?? 0
    return <TileMeter value={submitted} total={studentCount}>제출 {submitted}/{studentCount}명{progress?.toGrade ? ` · 채점 대기 ${progress.toGrade}` : ''}</TileMeter>
  }
  return null
}

// 게시한 선생님, or for the teachers the one who made a draft.
function peopleText(material) {
  if (material.published) return material.publishedBy ? '게시 ' + material.publishedBy : ''
  return material.authorName ? '작성 ' + material.authorName : ''
}

function tileFooter(material) {
  const people = peopleText(material)
  if (material.type !== 'assignment') return [formatDate(material.updatedAt ?? material.createdAt), people].filter(Boolean).join(' · ')
  return [material.dueAt ? formatDate(material.dueAt) + ' 마감' : '마감 없음', people].filter(Boolean).join(' · ')
}

function MaterialsView({ classroom, user, api, notify }) {
  const [materials, setMaterials] = useState(null)
  const [studentCount, setStudentCount] = useState(0)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const searchRef = useRef(null)
  const addButtonRef = useRef(null)
  const menuRef = useRef(null)
  const [selection, setSelection] = useState(null)
  const [editor, setEditor] = useState(null)
  const [showTypes, setShowTypes] = useState(false)
  const [loading, setLoading] = useState(null)
  const opening = useRef(null)
  const shown = useRef(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [arranging, setArranging] = useState(false)
  // An address naming a material shows a loading skeleton until it opens, not the list first.
  const start = useStartingRoute()
  const [arriving, setArriving] = useState(() => Boolean(start.material))
  const route = '/api/classes/' + encodeURIComponent(classroom.id) + '/materials'
  const manage = !!classroom.canManage || user?.role === 'admin'

  useEffect(() => {
    let active = true
    api(route).then((result) => {
      if (!active) return
      setMaterials(result.materials)
      setStudentCount(result.studentCount ?? 0)
      setError('')
    }).catch((reason) => {
      if (active) setError(reason.message)
    })
    return () => { active = false }
  }, [api, route, reload])

  useEffect(() => {
    if (selection || editor) return
    function shortcut(event) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape' && showTypes) {
        setShowTypes(false)
        addButtonRef.current?.focus()
      }
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !editingInput(event.target)) {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [selection, editor, showTypes])

  useEffect(() => {
    if (!showTypes) return
    function dismiss(event) {
      if (!menuRef.current?.contains(event.target)) setShowTypes(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [showTypes])

  const open = useCallback(async (id, { record = true } = {}) => {
    if (opening.current) return
    opening.current = id
    setLoading(id)
    try {
      const result = await api(route + '/' + id)
      setSelection(result.material)
      // Opening it counts as reading it (the server notes that too).
      setMaterials((list) => list?.map((item) => item.id === id && item.isNew ? { ...item, isNew: false } : item) ?? list)
      if (record) writeRoute({ material: id })
    } catch (reason) {
      notify(reason.message, 'error')
      if (!record) writeRoute({ material: null }, { push: false })
    } finally {
      opening.current = null
      setLoading(null)
      setArriving(false)
    }
  }, [api, route, notify])

  // Opens the material named in the address bar (a shared link, or the browser's back/forward).
  const showAddress = useCallback(() => {
    const id = readRoute().material
    setEditor(null)
    if (!id) {
      if (shown.current) setReload((value) => value + 1)
      setSelection(null)
    } else if (shown.current !== id) open(id, { record: false })
  }, [open])
  useEffect(() => {
    shown.current = selection?.id ?? null
  }, [selection])
  useEffect(() => {
    if (readRoute().material) showAddress()
  }, [showAddress])
  useHistoryNavigation(showAddress)

  function close() {
    setSelection(null)
    writeRoute({ material: null })
    setReload((value) => value + 1)
  }

  function cache(material) {
    setMaterials((list) => {
      const previous = list ?? []
      return previous.some((item) => item.id === material.id)
        ? previous.map((item) => item.id === material.id ? { ...item, ...material } : item)
        : [material, ...previous]
    })
    setSelection(material)
    writeRoute({ material: material.id })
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
  if (arriving && !selection) return <div className="qb-materials"><MotionSkeleton label="자료를 여는 중입니다." /></div>
  if (selection) return <div className="qb-materials"><MaterialDetails
    key={selection.id} material={selection} route={route + '/' + selection.id} api={api} notify={notify} manage={manage} user={user}
    onEdit={() => setEditor({ type: selection.type, material: selection })} onClose={close} onSave={store}
    onDuplicate={(material) => { cache(material); setEditor({ type: material.type, material }); notify('복제본을 초안으로 만들었습니다.') }}
    onDelete={() => { setMaterials((list) => list.filter((item) => item.id !== selection.id)); setSelection(null); writeRoute({ material: null }, { push: false }); notify('자료를 삭제했습니다.') }}
  /></div>

  // 순서 바꾸기: every material of the class, drafts too, in the order students will see.
  async function reorder(ids) {
    await api(route + '/order', { method: 'PUT', body: { ids } })
    setMaterials((list) => ids.map((id) => list.find((item) => item.id === id)).filter(Boolean))
    setArranging(false)
    notify('자료 순서를 저장했어요.')
  }

  const visible = (materials ?? []).filter((material) => {
    if (filter !== 'all' && material.type !== filter) return false
    return searchText(material.title + ' ' + (material.description ?? '')).includes(searchText(query))
  })
  if (arranging && materials) {
    return <section className="qb-materials" aria-label="클래스 학습 자료">
      <div className="qb-material-heading">
        <div><h2>학습 자료</h2><p>{classroom.name}의 암기카드, 과제와 수업 자료를 확인하세요.</p></div>
      </div>
      <ReorderList noun="자료" onCancel={() => setArranging(false)} onSave={reorder}
        items={materials.map((material) => {
          const { Icon, label } = typeDetails[material.type]
          return {
            id: material.id, title: material.title, icon: <Icon size={17} />,
            detail: label + (material.type === 'cards' ? ' · ' + (material.cardCount ?? material.cards?.length ?? 0) + '개' : '') + (material.description ? ' · ' + material.description : ''),
            tag: { label: publishText(material.published), tone: material.published ? 'live' : undefined },
          }
        })} />
    </section>
  }
  return (
    <section className="qb-materials" aria-label="클래스 학습 자료">
      <div className="qb-material-heading">
        <div><h2>학습 자료</h2><p>{classroom.name}의 암기카드, 과제와 수업 자료를 확인하세요.</p></div>
        {manage && <div className="qb-add-wrap" ref={menuRef}>
          <Action strong large onClick={() => setShowTypes(!showTypes)} ref={addButtonRef} aria-expanded={showTypes}><Plus size={18} /> 새 자료</Action>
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
        <label className="qb-material-search"><Search size={17} /><span className="qb-visually-hidden">자료 검색</span><input type="search" ref={searchRef} aria-keyshortcuts="/" placeholder="자료 검색" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {manage && materials?.length > 1 && <Action onClick={() => { setShowTypes(false); setArranging(true) }}><ArrowUpDown size={16} aria-hidden="true" /> 순서 바꾸기</Action>}
      </div>
      {error ? (
        <Empty title="자료를 불러오지 못했습니다."><p role="alert">{error}</p><Action onClick={() => setReload(reload + 1)}>다시 시도</Action></Empty>
      ) : !materials ? <MotionSkeleton label="자료를 불러오는 중입니다." /> : !visible.length ? (
        <Empty icon={Layers3} title={materials.length ? '조건에 맞는 자료가 없습니다.' : '등록된 자료가 없습니다.'}>
          {manage && !materials.length && <Action onClick={() => setShowTypes(true)}><Plus size={16} /> 첫 자료 만들기</Action>}
        </Empty>
      ) : (
        <div className="qb-material-grid">
          {visible.map((material, index) => {
            const { Icon, label } = typeDetails[material.type]
            return <button className="qb-material-tile" key={material.id} type="button" onClick={() => open(material.id)} aria-busy={loading === material.id || undefined} style={{ '--i': Math.min(index, 12) }}>
              <span className="qb-tile-top"><span className={'qb-material-icon qb-icon-' + material.type}><Icon size={21} /></span><span className="qb-tile-tags">{material.isNew && <span className="qb-small-tag qb-tag-new">새 자료</span>}{manage ? <span className={'qb-small-tag' + (material.published ? ' qb-published' : '')}>{publishText(material.published)}</span> : <LearnerTag material={material} />}</span></span>
              <span className="qb-tile-body"><span className="qb-detail-type">{label}{material.type === 'cards' && ' · ' + (material.cardCount ?? material.cards?.length ?? 0) + '개'}</span><strong>{material.title}</strong>{material.description && <span className="qb-tile-description">{material.description}</span>}
                <TileProgress material={material} manage={manage} studentCount={studentCount} /></span>
              <span className="qb-tile-footer"><span>{tileFooter(material)}</span> <ArrowRight size={17} /></span>
            </button>
          })}
        </div>
      )}
    </section>
  )
}

// What to say to an AI app once it is connected, by task. Each can be copied as it stands.
const MCP_PROMPTS = [
  ['시험 만들기', [
    '수학 클래스에 "이차함수" 단원평가를 초안으로 만들어 줘. 5지선다 10문항, 문항마다 3점, 해설도 달아 줘. 그래프가 필요한 문항은 그래프로 넣고 graph_preview로 그림을 확인해 줘.',
    '국어 클래스에 아래 지문으로 수능형 독서 문항 4개를 만들어 줘. 공통 지문으로 묶고 <보기> 문항도 하나 넣어 줘.\n(지문 붙여 넣기)',
    '첨부한 시험지 PDF로 PDF 시험을 만들어 줘. 문제지 PDF를 올리고, 정답은 1번 ③, 2번 ①, 3번 ② 또는 ④(중복 정답)… 배점은 모두 4점이야.',
  ]],
  ['채점과 결과', [
    '"1학기 중간고사" 결과를 표로 보여 주고, 정답률이 낮은 문항 3개와 학생들이 많이 고른 오답을 알려 줘.',
    '"1학기 중간고사"의 서술형 답안을 채점 기준대로 채점해 줘. 저장하기 전에 학생별 점수와 피드백을 먼저 보여 주고, 내가 좋다고 하면 저장해 줘.',
    '"독서 감상문" 과제 제출물을 읽고 10점 만점으로 점수와 한 줄 피드백을 정리해 줘. 저장은 내가 확인한 뒤에 해 줘.',
  ]],
  ['학습 자료', [
    '영어 클래스에 수능 필수 영단어 50개로 단어 카드를 만들어 줘. 뜻과 예문을 넣고, 게시는 하지 마.',
    '지난 시험에서 많이 틀린 문항과 비슷한 연습 문제 5개로 모의시험을 만들어 줘. 제출하면 바로 해설이 보이게 해 줘.',
  ]],
  ['클래스 관리', [
    '수학 클래스 초대 링크를 만들어 줘. 7일 동안 30명까지 쓸 수 있게.',
    '수학 클래스에 가입 신청한 학생 목록을 보여 주고, 내가 고른 학생만 승인해 줘.',
  ]],
]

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
  const command = `claude mcp add --transport http questionbank ${endpoint} --header "Authorization: Bearer <발급한 토큰>"`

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
      notify('복사하지 못했습니다. 내용을 선택해 직접 복사해 주세요.', 'error')
    }
  }

  const settings = <div className="qb-form-panel" id="qb-mcp-settings">
    <div className="qb-panel-title"><h3>클라이언트 설정</h3><Action onClick={() => copy(config, '설정 예시를 복사했습니다.')}><Copy size={16} /> 설정 복사</Action></div>
    <p className="qb-hint">MCP 설정 파일(Cursor 등)에 넣는 예시입니다. Streamable HTTP를 고르고, <code>&lt;발급한 토큰&gt;</code> 자리에 위에서 발급한 토큰을 넣으세요. 현재 계정에 허용된 클래스 권한이 적용됩니다.</p>
    <pre className="qb-mcp-config"><code>{config}</code></pre>
    <div className="qb-panel-title qb-mcp-subtitle"><h4>Claude Code에서는 명령 한 줄로</h4><Action onClick={() => copy(command, '명령을 복사했습니다.')}><Copy size={16} /> 명령 복사</Action></div>
    <pre className="qb-mcp-config"><code>{command}</code></pre>
    <details className="qb-mcp-tools">
      <summary>지원하는 작업</summary>
      <dl>
        <dt>클래스</dt><dd>찾기, 정보 보기·만들기·바꾸기·삭제, 구성원 역할·내보내기, 가입 신청 승인, 초대 링크 만들기·닫기</dd>
        <dt>시험</dt><dd>조회, 생성, 편집, 게시·게시 내리기, 정답 공개, 복제, 삭제, 시험지·정답지 PDF 받기, PDF 시험 원본 올리기</dd>
        <dt>채점과 결과</dt><dd>결과와 문항별 통계, 학생 답안 보기, 점수·피드백 저장, 서술형 AI 채점 제안</dd>
        <dt>학습 자료</dt><dd>조회, 생성, 편집, 게시, 복제, PDF 올리기·받기, 카드 일괄 등록, 단어 카드 학습 현황, 과제 제출물 보기·채점, 삭제</dd>
        <dt>그래프</dt><dd>그래프를 그림으로 미리 보고 잘못 쓴 줄 찾기</dd>
      </dl>
    </details>
  </div>

  return (
    <section className="qb-materials qb-mcp" aria-label="MCP 연결">
      <div className="qb-form-panel qb-mcp-guide">
        <div className="qb-panel-title"><h3>이렇게 쓰세요</h3></div>
        <p className="qb-hint">Claude 같은 AI 앱을 연결하면, 말로 부탁해서 시험을 만들고 채점하고 클래스를 관리할 수 있어요.</p>
        <ol className="qb-mcp-steps">
          <li><strong>토큰 발급</strong><span>아래 <a href="#qb-mcp-token">연결 토큰</a>에서 이름을 적고 발급한 뒤 복사하세요. 토큰은 한 번만 보여요.</span></li>
          <li><strong>AI 앱에 연결</strong><span>MCP를 지원하는 AI 앱(Claude Code, Cursor 등)의 MCP 설정에 <a href="#qb-mcp-settings">클라이언트 설정</a>을 붙여 넣고 토큰 자리만 바꾸세요.</span></li>
          <li><strong>말로 부탁하기</strong><span>먼저 &ldquo;내 클래스 보여 줘&rdquo;로 연결을 확인하고, 아래 예시처럼 평소 말투로 부탁하세요. 클래스 이름과 시험 제목을 함께 말하면 더 정확해요.</span></li>
        </ol>
        <ul className="qb-mcp-tips">
          <li>AI는 <strong>내 계정의 권한</strong>으로 일해요. 내가 선생님인 클래스만 다룰 수 있어요.</li>
          <li>AI가 만든 시험과 자료는 <strong>초안</strong>으로 저장돼요. 사이트에서 미리 보고 게시하세요.</li>
          <li>삭제, 점수 저장, 게시처럼 되돌리기 어려운 일은 &ldquo;하기 전에 먼저 보여 줘&rdquo;라고 덧붙이면 안전해요.</li>
          <li>토큰은 비밀번호처럼 다루고, 쓰지 않는 토큰은 폐기하세요.</li>
        </ul>
      </div>
      <div className="qb-form-panel" id="qb-mcp-token">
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
      {settings}
      <div className="qb-form-panel">
        <div className="qb-panel-title"><h3>이렇게 부탁해 보세요</h3></div>
        <p className="qb-hint">그대로 복사해 클래스 이름과 제목만 바꿔 쓰세요.</p>
        {MCP_PROMPTS.map(([group, prompts]) => <section className="qb-mcp-prompts" key={group} aria-label={group}>
          <h4>{group}</h4>
          <ul>
            {prompts.map((prompt) => <li key={prompt}>
              <p>{prompt}</p>
              <button type="button" className="qb-action" aria-label="이 예시 복사" title="복사" onClick={() => copy(prompt, '예시를 복사했습니다.')}><Copy size={15} /></button>
            </li>)}
          </ul>
        </section>)}
      </div>
    </section>
  )
}
