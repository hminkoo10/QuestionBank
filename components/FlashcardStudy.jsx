'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Brain, Check, ChevronLeft, ChevronRight, CircleHelp, Clock3, CornerUpLeft, Headphones, History, Keyboard, Layers3, RotateCcw, Settings2, Shuffle, SpellCheck, Star, Target, Volume2, X } from 'lucide-react'
import './flashcard-study.css'

const modes = [
  ['flip', '카드', Layers3, '카드를 뒤집으며 뜻을 확인해요.'],
  ['multiple', '선택 퀴즈', CircleHelp, '보기에서 정답을 골라요.'],
  ['write', '주관식', Keyboard, '기억나는 답을 직접 입력해요.'],
  ['match', '짝 맞추기', Shuffle, '앞면과 뒷면을 연결해요.'],
  ['spell', '철자 배열', SpellCheck, '글자 순서를 맞춰 답을 완성해요.'],
  ['listen', '듣고 쓰기', Headphones, '발음을 듣고 앞면의 단어를 입력해요.'],
  ['review', '복습', RotateCcw, '오늘 복습할 카드를 다시 봐요.'],
  ['test', '테스트', Check, '제한 시간에 맞춰 풀고 점수를 확인해요.'],
]

const ratings = [
  ['again', '다시'],
  ['hard', '어려움'],
  ['good', '기억함'],
  ['easy', '쉬움'],
]

const supportsChoice = (cards) => new Set(cards.map((card) => normalize(card.back))).size > 1
const dateFormat = new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short'})
const scopeLabels = {all: '전체', favorites: '즐겨찾기', weak: '취약 카드'}
const preferenceKey = 'qbank-card-practice-v1'
const defaultPreferences = {startSide: 'front', shuffle: false, autoplay: false}

async function leaveMotion(element, direction) {
  if (!element?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const transform = direction
    ? `translateX(${direction === 'back' ? 42 : -42}px) scale(.97)`
    : 'translateY(10px) scale(.985)'
  const animation = element.animate([
    {opacity: 1, transform: 'none'},
    {opacity: 0, transform},
  ], {duration: direction ? 160 : 145, easing: 'cubic-bezier(.4,0,.72,.4)', fill: 'forwards'})
  await animation.finished.catch(() => {})
  window.requestAnimationFrame(() => animation.cancel())
}

function PracticeSettings({value, onChange}) {
  const directionId = useId()
  return <details className="qb-fs-settings">
    <summary><Settings2 size={17} /> 학습 설정</summary>
    <div className="qb-fs-settings-grid">
      <fieldset>
        <legend>카드·복습에서 먼저 볼 면</legend>
        {['front', 'back'].map((side) => <label key={side} className="qb-fs-side-option">
          <input type="radio" name={directionId} checked={value.startSide === side} onChange={() => onChange({startSide: side})} />
          {side === 'front' ? '앞면' : '뒷면'}
        </label>)}
      </fieldset>
      <div className="qb-fs-preference-toggles">
        <label><input type="checkbox" checked={value.shuffle} onChange={(event) => onChange({shuffle: event.target.checked})} /> 카드·복습 순서 섞기</label>
        <label><input type="checkbox" checked={value.autoplay} onChange={(event) => onChange({autoplay: event.target.checked})} /> 표시된 면의 발음 자동 재생</label>
      </div>
    </div>
  </details>
}

function timeText(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
}

function CardGoal({goal, mastered, preview}) {
  if (!goal) return null
  return <div className="qb-fs-goal">
    <div className="qb-fs-goal-mark"><Target size={20} /></div>
    <div><strong>암기 목표</strong><p>{goal.dueAt ? dateFormat.format(new Date(goal.dueAt)) + '까지 ' : ''}{goal.minMastered}개 암기</p></div>
    {!preview && <span className={mastered >= goal.minMastered ? 'qb-fs-goal-met' : ''}>{mastered >= goal.minMastered ? '달성 완료' : `${mastered} / ${goal.minMastered}`}</span>}
  </div>
}

function TestHistory({sessions, loading, error, retry}) {
  return <details className="qb-fs-history">
    <summary><History size={17} /> 테스트 기록 <span>{sessions.length}회</span></summary>
    {loading ? <p role="status">기록을 불러오는 중입니다.</p> : error ? <p role="alert">기록을 불러오지 못했습니다. <button type="button" className="qb-action" onClick={retry}>다시 확인</button></p> :
      sessions.length === 0 ? <p>테스트를 완료하면 점수를 확인할 수 있습니다.</p> : <ul>
        {sessions.map(session => <li key={session.id}>
          <span><strong>{Math.round(100 * session.correct / session.total)}점</strong> · {session.correct} / {session.total}개</span>
          {session.durationSeconds != null && <span>소요 {timeText(session.durationSeconds)}</span>}
          <time dateTime={session.completedAt}>{dateFormat.format(new Date(session.completedAt))}</time>
        </li>)}
      </ul>}
  </details>
}

function shuffled(values) {
  const items = [...values]
  for (let index = items.length - 1; index > 0; index -= 1) {
    const selected = Math.floor(Math.random() * (index + 1))
    ;[items[index], items[selected]] = [items[selected], items[index]]
  }
  return items
}

function normalize(text) {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

export function speakCard(card, notify) {
  if (!('speechSynthesis' in window)) {
    notify('이 브라우저에서는 발음 듣기를 지원하지 않습니다.')
    return
  }
  const utterance = new SpeechSynthesisUtterance(card.pronunciation || card.front)
  utterance.lang = /[가-힣]/.test(utterance.text) ? 'ko-KR' : 'en-US'
  utterance.rate = 0.88
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(utterance)
}

function speakSide(card, back, notify) {
  speakCard(back ? {front: card.back} : card, notify)
}

function userImageUrl(value) {
  if (!value) return null
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value)) return value
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

export function CardImage({ value, alt }) {
  const src = userImageUrl(value)
  return src ? <img className="qb-card-image" src={src} alt={alt} referrerPolicy="no-referrer" /> : null
}

export default function FlashcardStudy({ material, progress, saveResult, notify, onExit, preview, api, route }) {
  const cards = material.cards ?? []
  const progressByCard = new Map(progress.map((item) => [item.cardId, item]))
  const dueCount = cards.filter((card) => {
    const item = progressByCard.get(card.id)
    return !item?.dueAt || new Date(item.dueAt) <= new Date()
  }).length
  const reviewed = cards.filter((card) => progressByCard.has(card.id)).length
  const mastered = cards.filter((card) => progressByCard.get(card.id)?.streak >= 3).length
  const weakCards = cards.filter((card) => {
    const item = progressByCard.get(card.id)
    return item?.result === 'again' || item?.result === 'hard'
  })
  const [mode, setMode] = useState(null)
  const [scope, setScope] = useState('all')
  const [preferences, setPreferences] = useState(defaultPreferences)
  const [cardDirection, setCardDirection] = useState('forward')
  const [favorites, setFavorites] = useState([])
  const [sessions, setSessions] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(!preview)
  const [historyError, setHistoryError] = useState(false)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [starSaving, setStarSaving] = useState(false)
  const [queue, setQueue] = useState([])
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [input, setInput] = useState('')
  const [draftAnswer, setDraftAnswer] = useState(null)
  const [results, setResults] = useState([])
  const [choices, setChoices] = useState([])
  const [letters, setLetters] = useState([])
  const [picked, setPicked] = useState([])
  const [matched, setMatched] = useState([])
  const [selected, setSelected] = useState(null)
  const [matchOptions, setMatchOptions] = useState([])
  const [wrongPair, setWrongPair] = useState(null)
  const [busy, setBusy] = useState(false)
  const [minutes, setMinutes] = useState(5)
  const [testRun, setTestRun] = useState(null)
  const [testRemaining, setTestRemaining] = useState(null)
  const [testFinishedAt, setTestFinishedAt] = useState(null)
  const [saveState, setSaveState] = useState(null)
  const [saveRetry, setSaveRetry] = useState(0)
  const answerId = useId()
  const cardFace = useRef(null)
  const answerField = useRef(null)
  const nextAnswer = useRef(null)
  const resultHeading = useRef(null)
  const modeStage = useRef(null)
  const cardStage = useRef(null)
  const progressLock = useRef(false)

  const current = queue[index]
  const finished = Boolean(mode && (mode === 'match' ? matched.length === queue.length : index >= queue.length || (mode === 'test' && testFinishedAt)))
  const flipMode = mode === 'flip' || mode === 'review'
  const showingBack = flipMode && flipped !== (preferences.startSide === 'back')
  const activeMode = modes.find(([key]) => key === mode)
  const favoriteCards = cards.filter(card => favorites.includes(card.id))
  const activeCards = scope === 'favorites' ? favoriteCards : scope === 'weak' ? weakCards : cards
  const dueCards = activeCards.filter(card => {
    const item = progressByCard.get(card.id)
    return !item?.dueAt || new Date(item.dueAt) <= new Date()
  })
  const resultByCard = useMemo(() => new Map(results.map(result => [result.card.id, result])), [results])
  const currentRating = current && resultByCard.get(current.id)?.rating
  const correctCount = results.filter(result => result.correct).length
  const recordedTest = mode === 'test' ? sessions.find(session => session.id === testRun?.id) : null
  const mistakes = finished ? queue.filter(card => {
    const result = resultByCard.get(card.id)
    return flipMode ? result && !result.correct : !result?.correct
  }) : []
  const unratedCards = finished && flipMode ? queue.filter(card => !resultByCard.has(card.id)) : []
  const position = mode === 'match' ? matched.length : finished ? queue.length : index
  const personalApi = !preview && api && route

  useEffect(() => () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }, [])

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(preferenceKey) || 'null')
      if (saved) setPreferences({
        startSide: saved.startSide === 'back' ? 'back' : 'front',
        shuffle: saved.shuffle === true,
        autoplay: saved.autoplay === true,
      })
    } catch {
      // Storage can be unavailable in a private browser session.
    }
  }, [])

  useEffect(() => {
    if (flipMode && current && !finished && preferences.autoplay && 'speechSynthesis' in window) {
      speakSide(current, showingBack, notify)
    }
  }, [current, finished, flipMode, notify, preferences.autoplay, showingBack])

  function changePreferences(change) {
    const next = {...preferences, ...change}
    setPreferences(next)
    try { window.localStorage.setItem(preferenceKey, JSON.stringify(next)) } catch {
      // The choices still apply to the current view.
    }
  }

  useEffect(() => {
    if (!personalApi) return
    let active = true
    api(route + '/favorites').then(data => {
      if (active) setFavorites(data.favorites)
    }).catch(error => {
      if (active) notify(error.message, 'error')
    })
    return () => {active = false}
  }, [api, notify, personalApi, route])

  useEffect(() => {
    if (!personalApi) return
    let active = true
    api(route + '/sessions').then(data => {
      if (active) {
        setSessions(data.sessions)
        setHistoryError(false)
      }
    }).catch(() => {
      if (active) setHistoryError(true)
    }).finally(() => {
      if (active) setLoadingHistory(false)
    })
    return () => {active = false}
  }, [api, historyVersion, personalApi, route])

  useEffect(() => {
    if (mode !== 'test' || !testRun || testFinishedAt) return
    function tick() {
      const remaining = Math.max(0, Math.ceil((testRun.deadline - Date.now()) / 1000))
      setTestRemaining(remaining)
      if (!remaining && !progressLock.current) setTestFinishedAt(testRun.deadline)
    }
    tick()
    const handle = window.setInterval(tick, 250)
    return () => window.clearInterval(handle)
  }, [mode, testFinishedAt, testRun])

  useEffect(() => {
    if (!personalApi || mode !== 'test' || !testRun || !testFinishedAt || !finished || queue.length === 0) return
    let active = true
    setSaveState('saving')
    const body = {
      id: testRun.id, mode: 'timed-test',
      answers: queue.map(card => ({cardId: card.id, answer: resultByCard.get(card.id)?.answer ?? ''})),
      durationSeconds: Math.max(0, Math.floor((testFinishedAt - testRun.startedAt) / 1000)), limitSeconds: testRun.limitSeconds,
    }
    api(route + '/sessions', {method: 'POST', body}).then(({session}) => {
      if (active) {
        setSessions(previous => [session, ...previous.filter(item => item.id !== session.id)])
        setSaveState('saved')
      }
    }).catch(() => {
      if (active) setSaveState('error')
    })
    return () => {active = false}
  }, [api, finished, mode, personalApi, queue, resultByCard, route, saveRetry, testFinishedAt, testRun])

  useEffect(() => {
    if (!mode || busy) return
    if (finished) {
      resultHeading.current?.focus({preventScroll: true})
      return
    }
    const target = draftAnswer ? nextAnswer.current : answerField.current || cardFace.current
    target?.focus({preventScroll: true})
  }, [busy, draftAnswer, finished, index, mode])

  async function toggleFavorite(card) {
    if (!personalApi || starSaving) return
    setStarSaving(true)
    try {
      const { starred } = await api(route + '/favorites/' + encodeURIComponent(card.id), {
        method: 'PUT', body: {starred: !favorites.includes(card.id)},
      })
      setFavorites(previous => starred ? [...new Set([...previous, card.id])] : previous.filter(id => id !== card.id))
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setStarSaving(false)
    }
  }

  function prepareCard(card, currentMode) {
    setInput('')
    setDraftAnswer(null)
    setFlipped(false)
    setPicked([])
    if (!card) return
    if (currentMode === 'multiple') {
      const seen = new Set([normalize(card.back)])
      const distractors = []
      for (const other of shuffled(cards)) {
        if (seen.has(normalize(other.back))) continue
        seen.add(normalize(other.back))
        distractors.push(other.back)
        if (distractors.length === 3) break
      }
      setChoices(shuffled([card.back, ...distractors]))
    }
    if (currentMode === 'spell') {
      const graphemes = typeof Intl.Segmenter === 'function'
        ? [...new Intl.Segmenter().segment(card.back)].map(({ segment }) => segment)
        : Array.from(card.back)
      setLetters(shuffled(graphemes.map((value, position) => ({ value, position }))))
    }
  }

  async function transitionMode(nextMode, prepare) {
    if (progressLock.current) return
    progressLock.current = true
    setBusy(true)
    try {
      await leaveMotion(modeStage.current)
      prepare?.()
      if (nextMode === 'exit') onExit()
      else setMode(nextMode)
    } finally {
      progressLock.current = false
      setBusy(false)
    }
  }

  function start(nextMode, subset) {
    const eligible = subset ?? (nextMode === 'review' ? dueCards : activeCards)
    if (!eligible.length) return
    transitionMode(nextMode, () => {
      const shuffleDeck = ['test', 'match', 'multiple'].includes(nextMode)
        || (preferences.shuffle && ['flip', 'review'].includes(nextMode))
      const items = shuffleDeck ? shuffled(eligible) : eligible
      if (nextMode === 'test') {
        const startedAt = Date.now()
        const limitSeconds = minutes * 60
        setTestRun({id: crypto.randomUUID(), startedAt, deadline: startedAt + limitSeconds * 1000, limitSeconds})
        setTestRemaining(limitSeconds)
        setTestFinishedAt(null)
        setSaveState(null)
      }
      setQueue(items)
      setResults([])
      setIndex(0)
      setCardDirection('forward')
      setMatched([])
      setSelected(null)
      setWrongPair(null)
      setMatchOptions(nextMode === 'match' ? shuffled(items.slice(0, 5)) : [])
      prepareCard(items[0], nextMode)
    })
  }

  async function moveDirection(delta) {
    const nextIndex = index + delta
    if (!flipMode || progressLock.current || nextIndex < 0 || nextIndex > queue.length) return
    const direction = delta < 0 ? 'back' : 'forward'
    progressLock.current = true
    setBusy(true)
    try {
      await leaveMotion(cardStage.current, direction)
      setCardDirection(direction)
      setIndex(nextIndex)
      prepareCard(queue[nextIndex], mode)
    } finally {
      progressLock.current = false
      setBusy(false)
    }
  }

  async function confirmCard(result, answer = draftAnswer) {
    const submittedAt = Date.now()
    if (!current || progressLock.current || currentRating || (mode === 'test' && submittedAt >= testRun.deadline)) return
    progressLock.current = true
    setBusy(true)
    try {
      if (!preview) await saveResult(current.id, mode, result)
      if (mode !== 'test' || Date.now() + 300 < testRun.deadline) await leaveMotion(cardStage.current, 'forward')
      setResults([...results, { card: current, correct: ['good', 'easy'].includes(result), answer: answer?.value, rating: result }])
      setCardDirection('forward')
      setIndex(index + 1)
      if (mode === 'test' && index + 1 === queue.length) setTestFinishedAt(submittedAt)
      prepareCard(queue[index + 1], mode)
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      progressLock.current = false
      setBusy(false)
    }
  }

  function submitAnswer(value) {
    if (progressLock.current || draftAnswer || !current) return
    const expected = mode === 'listen' ? current.front : current.back
    const correct = normalize(value) === normalize(expected)
    const feedback = { value, expected, correct }
    if (mode === 'test') {
      confirmCard(correct ? 'good' : 'again', feedback)
    } else {
      setDraftAnswer(feedback)
    }
  }

  async function matchAnswer(card) {
    if (progressLock.current || !selected || matched.includes(card.id)) return
    if (normalize(card.back) !== normalize(selected.back)) {
      setWrongPair(card.id)
      return
    }
    progressLock.current = true
    setBusy(true)
    try {
      if (!preview) await saveResult(selected.id, mode, 'good')
      const nextMatched = [...matched, selected.id]
      if (nextMatched.length % 5 === 0 || nextMatched.length === queue.length) {
        await leaveMotion(cardStage.current, 'forward')
        setCardDirection('forward')
      }
      if (card.id !== selected.id) {
        setMatchOptions(matchOptions.map((other) => other.id === selected.id ? card : other.id === card.id ? selected : other))
      }
      setMatched(nextMatched)
      setResults([...results, { card: selected, correct: true, answer: card.back }])
      if (nextMatched.length % 5 === 0) {
        setMatchOptions(shuffled(queue.slice(nextMatched.length, nextMatched.length + 5)))
      }
      setSelected(null)
      setWrongPair(null)
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      progressLock.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!current || !activeMode || finished || busy) return
    function handleKey(event) {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
      const inStudy = event.target === document.body || event.target.closest?.('.qb-study')
      if (!inStudy || event.target.matches?.('input,textarea,select,[contenteditable=true]')) return
      if (flipMode && event.code === 'Space' && !event.target.matches?.('button,a,summary')) {
        event.preventDefault()
        setFlipped((value) => !value)
      }
      if (flipMode && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault()
        moveDirection(event.key === 'ArrowLeft' ? -1 : 1)
      }
      if (flipMode && flipped && !currentRating && /^[1-4]$/.test(event.key)) {
        event.preventDefault()
        confirmCard(ratings[Number(event.key) - 1][0])
      }
      if (mode === 'multiple' && !draftAnswer && /^[1-4]$/.test(event.key) && choices[Number(event.key) - 1] != null) {
        event.preventDefault()
        submitAnswer(choices[Number(event.key) - 1])
      }
      if ((flipMode || mode === 'listen') && event.code === 'KeyA') {
        event.preventDefault()
        speakSide(current, showingBack, notify)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  })

  function exit() {
    if (mode === 'test' && !finished && !window.confirm('테스트를 중단할까요? 중단하면 테스트 점수는 기록되지 않습니다.')) return
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    transitionMode(mode ? null : 'exit')
  }

  const currentStarred = current && favorites.includes(current.id)
  const canStar = personalApi && current && !finished && mode !== 'test' && mode !== 'match'
  const scopeCounts = {all: cards.length, favorites: favoriteCards.length, weak: weakCards.length}

  return (
    <section className="qb-study" aria-label="암기카드 학습">
      <div className="qb-section-actions">
        <button type="button" className="qb-action" onClick={exit} disabled={busy || saveState === 'saving'}>
          <ArrowLeft size={16} /> {mode ? '학습 모드' : '자료로 돌아가기'}
        </button>
        {preview && <span className="qb-small-tag">교사 미리보기</span>}
      </div>
      <div className="qb-fs-scene" ref={modeStage} key={mode ?? 'dashboard'}>
        {!mode ? (
          <>
            <div className="qb-study-heading">
              <div className="qb-study-emblem"><Brain size={26} /></div>
              <div>
                <h2>{material.title}</h2>
                {material.description && <p>{material.description}</p>}
                <span>{cards.length}개 카드 · 학습 {reviewed}개 · 복습 예정 {dueCount}개</span>
              </div>
            </div>
            <CardGoal goal={material.studyGoal} mastered={mastered} preview={preview} />
            {!!cards.length && <PracticeSettings value={preferences} onChange={changePreferences} />}
            {!!cards.length && !preview && (
              <div className="qb-fs-scopes" aria-label="학습할 카드">
                {Object.entries(scopeLabels).map(([key, label]) => <button type="button" className="qb-action" key={key} aria-pressed={scope === key} onClick={() => setScope(key)}>
                  {key === 'favorites' && <Star size={15} />} {label} <span>{scopeCounts[key]}</span>
                </button>)}
              </div>
            )}
            {!!activeCards.length && (
              <div className="qb-study-modes">
                {modes.map(([key, label, Icon, description]) => {
                  const disabled = busy || (key === 'review' && !dueCards.length)
                    || (key === 'multiple' && !supportsChoice(cards))
                    || (key === 'match' && activeCards.length < 2)
                  return <button type="button" key={key} onClick={() => key === 'test' ? transitionMode('test-setup') : start(key)} disabled={disabled}>
                    <Icon size={20} />
                    <strong>{label}</strong>
                    <span>{description}</span>
                  </button>
                })}
              </div>
            )}
            {!cards.length && <p className="qb-empty">아직 학습할 카드가 없습니다.</p>}
            {!!cards.length && !activeCards.length && <p className="qb-empty">{scope === 'favorites' ? '카드를 학습할 때 별표를 눌러 즐겨찾기에 담을 수 있습니다.' : '틀렸거나 어렵다고 표시한 카드가 여기에 모입니다.'}</p>}
            {personalApi && <TestHistory sessions={sessions} loading={loadingHistory} error={historyError} retry={() => {
              setLoadingHistory(true)
              setHistoryVersion(value => value + 1)
            }} />}
          </>
        ) : mode === 'test-setup' ? (
          <form className="qb-study-prompt qb-fs-test-setup" onSubmit={event => {event.preventDefault(); start('test')}}>
            <Clock3 size={24} />
            <h3>테스트 시작</h3>
            <p>{scopeLabels[scope]} · 카드 {activeCards.length}개</p>
            <label htmlFor={answerId}>제한 시간</label>
            <select id={answerId} className="qb-input" value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
              {[1, 3, 5, 10, 15, 30].map(value => <option key={value} value={value}>{value}분</option>)}
            </select>
            <button type="submit" className="qb-action qb-primary" disabled={busy}>테스트 시작 <ArrowRight size={15} /></button>
          </form>
        ) : (
          <>
            <div className="qb-study-progress">
              <div>
                <strong>{activeMode?.[1]}</strong>
                <div className="qb-fs-top-actions">
                  {mode === 'test' && !finished && <span className={'qb-fs-timer' + (testRemaining <= 15 ? ' qb-fs-timer-low' : '')} role="timer" aria-label={'남은 시간 ' + timeText(testRemaining ?? 0)}><Clock3 size={16} />{timeText(testRemaining ?? 0)}</span>}
                  <span>{mode === 'match' ? matched.length : finished ? queue.length : Math.min(index + 1, queue.length)} / {queue.length}</span>
                  {canStar && <button type="button" className={'qb-action qb-fs-star' + (currentStarred ? ' qb-fs-starred' : '')} aria-label="즐겨찾기" aria-pressed={currentStarred} disabled={starSaving} onClick={() => toggleFavorite(current)}><Star size={18} /></button>}
                </div>
              </div>
              <progress className="qb-visually-hidden" aria-label="학습 진도" max={queue.length || 1} value={position} />
              <div className="qb-fs-progress-track" aria-hidden="true"><span style={{width: 100 * position / (queue.length || 1) + '%'}} /></div>
            </div>
            <div className="qb-fs-card-stage" key={finished ? 'complete' : mode === 'match' ? Math.floor(matched.length / 5) : index} ref={cardStage} data-direction={cardDirection} data-complete={finished}>
              {finished ? (
                <div className="qb-study-result">
                  <div className="qb-study-emblem"><Check size={28} /></div>
                  <h2 ref={resultHeading} tabIndex="-1">{mode === 'test' ? '테스트 결과' : '학습 완료'}</h2>
                  {mode === 'test' && <strong className="qb-fs-score">{Math.round(100 * (recordedTest?.correct ?? correctCount) / queue.length)}점</strong>}
                  {flipMode ? <p>{results.length ? `평가한 카드 ${results.length}개 중 ${correctCount}개 기억함` : `카드 ${queue.length}개를 둘러봤습니다.`}{unratedCards.length > 0 && results.length > 0 ? ` · 미평가 ${unratedCards.length}개` : ''}</p> :
                    <p>{recordedTest?.correct ?? correctCount} / {queue.length}개 정답{mode === 'test' && testFinishedAt === testRun.deadline && index < queue.length ? ' · 제한 시간 종료' : ''}</p>}
                  {mode === 'test' && !preview && saveState && <p className="qb-fs-save-state" role="status">
                    {saveState === 'saving' ? '점수를 저장하고 있습니다.' : saveState === 'saved' ? '테스트 기록에 저장되었습니다.' : <>점수를 저장하지 못했습니다. <button type="button" className="qb-action" onClick={() => setSaveRetry(value => value + 1)}>다시 저장</button></>}
                  </p>}
                  {mistakes.length > 0 && (
                    <ul>
                      {mistakes.map(card => {
                        const result = resultByCard.get(card.id)
                        return <li key={card.id}><strong>{card.front}</strong><span>{card.back}{result?.answer ? ' · 내 답안 ' + result.answer : mode === 'test' ? ' · 미응답' : ''}</span></li>
                      })}
                    </ul>
                  )}
                  <div className="qb-section-actions">
                    <button type="button" className="qb-action" disabled={busy || saveState === 'saving'} onClick={() => transitionMode(null)}>모드 선택</button>
                    {unratedCards.length > 0 && <button type="button" className="qb-action" disabled={busy} onClick={() => start(mode, unratedCards)}>미평가 카드 보기</button>}
                    {mistakes.length > 0 && <button type="button" className="qb-action qb-primary" disabled={busy || saveState === 'saving'} onClick={() => start(mode === 'test' ? 'write' : mode, mistakes)}>{flipMode ? '어려운 카드 다시 보기' : '틀린 카드 다시 학습'}</button>}
                  </div>
                </div>
              ) : mode === 'match' ? (
                <div className="qb-matching">
                  <p>왼쪽에서 단어를 고르고 오른쪽에서 뜻을 골라 주세요.</p>
                  <div className="qb-matching-board">
                    <div>
                      {queue.slice(Math.floor(matched.length / 5) * 5, Math.floor(matched.length / 5) * 5 + 5).map((card) => (
                        <button type="button" key={card.id} disabled={busy || matched.includes(card.id)} aria-pressed={selected?.id === card.id} onClick={() => { setSelected(card); setWrongPair(null) }}>
                          {card.front}
                        </button>
                      ))}
                    </div>
                    <div>
                      {matchOptions.map((card) => (
                        <button type="button" key={card.id} disabled={busy || !selected || matched.includes(card.id)} className={wrongPair === card.id ? 'qb-wrong-choice' : ''} onClick={() => matchAnswer(card)}>
                          {card.back}
                        </button>
                      ))}
                    </div>
                  </div>
                  {wrongPair && <p aria-live="polite">다른 뜻을 골라 보세요.</p>}
                </div>
              ) : flipMode ? (
                <>
                  <button type="button" ref={cardFace} className={'qb-flashcard' + (showingBack ? ' qb-flashcard-back' : '')} aria-pressed={flipped} aria-disabled={busy} onClick={() => {
                    if (!progressLock.current) setFlipped(!flipped)
                  }}>
                    <span className="qb-fs-card-content" data-flipped={flipped} key={String(flipped)}>
                      <span>{showingBack ? '뒷면' : '앞면'}</span>
                      <CardImage value={showingBack ? current.backImage : current.frontImage} alt={showingBack ? '뒷면 자료 이미지' : '앞면 자료 이미지'} />
                      <strong>{showingBack ? current.back : current.front}</strong>
                    </span>
                    <small>클릭하거나 스페이스 키를 눌러 뒤집기</small>
                  </button>
                  <div className="qb-study-ratings">
                    <button type="button" className="qb-action" title="A 키로 발음 듣기" aria-keyshortcuts="A" onClick={() => speakSide(current, showingBack, notify)}><Volume2 size={17} /> 발음</button>
                    {ratings.map(([result, label], shortcut) => (
                      <button type="button" className={'qb-action' + (result === 'good' ? ' qb-primary' : '')} key={result} aria-keyshortcuts={String(shortcut + 1)} onClick={() => confirmCard(result)} disabled={!flipped || busy || Boolean(currentRating)}><kbd aria-hidden="true">{shortcut + 1}</kbd>{label}</button>
                    ))}
                  </div>
                  <nav className="qb-fs-card-nav" aria-label="카드 이동">
                    <button type="button" className="qb-action" onClick={() => moveDirection(-1)} aria-keyshortcuts="ArrowLeft" disabled={index === 0 || busy}><ChevronLeft size={17} /> 이전 카드</button>
                    {currentRating && <span><Check size={15} /> {ratings.find(([name]) => name === currentRating)?.[1]}</span>}
                    <button type="button" className="qb-action" onClick={() => moveDirection(1)} aria-keyshortcuts="ArrowRight" disabled={busy}>{index === queue.length - 1 ? '학습 요약' : '다음 카드'} <ChevronRight size={17} /></button>
                  </nav>
                </>
              ) : (
                <form className="qb-study-prompt" onSubmit={(event) => { event.preventDefault(); submitAnswer(mode === 'spell' ? picked.map((letter) => letter.value).join('') : input) }}>
                  {mode === 'listen' ? <button type="button" className="qb-action qb-primary" onClick={() => speakCard(current, notify)}><Volume2 size={18} /> 발음 듣기</button> : <>
                    <CardImage value={current.frontImage} alt="문제 이미지" />
                    <h3>{current.front}</h3>
                  </>}
                  {mode === 'multiple' ? <div className="qb-study-choices">
                    {choices.map((choice, shortcut) => (
                      <button key={choice} type="button" className="qb-action" aria-keyshortcuts={String(shortcut + 1)} aria-pressed={draftAnswer?.value === choice} onClick={() => submitAnswer(choice)} disabled={!!draftAnswer || busy}><kbd aria-hidden="true">{shortcut + 1}</kbd>{choice}</button>
                    ))}
                  </div> : mode === 'spell' ? <>
                    <div className="qb-spell-answer" aria-live="polite">{picked.length ? picked.map(({ value }) => value).join('') : '글자를 차례대로 선택하세요'}</div>
                    <div className="qb-spell-letters">
                      {letters.map((letter) => <button key={letter.position} type="button" disabled={!!draftAnswer || busy || picked.includes(letter)} className="qb-action" onClick={() => setPicked([...picked, letter])}>{letter.value === ' ' ? '␣' : letter.value}</button>)}
                      <button type="button" className="qb-action" disabled={!picked.length || !!draftAnswer || busy} onClick={() => setPicked(picked.slice(0, -1))}><CornerUpLeft size={15} /> 지우기</button>
                    </div>
                    <button type="submit" className="qb-action qb-primary" disabled={!picked.length || !!draftAnswer || busy}>채점</button>
                  </> : <>
                    <label className="qb-visually-hidden" htmlFor={answerId}>답안 입력</label>
                    <input id={answerId} ref={answerField} key={current.id} className="qb-input" autoComplete="off" placeholder="답을 입력하세요" value={input} onChange={(event) => setInput(event.target.value)} disabled={!!draftAnswer || busy} />
                    <button type="submit" className="qb-action qb-primary" disabled={!input.trim() || !!draftAnswer || busy}>{mode === 'test' ? '답안 제출' : '채점'}</button>
                  </>}
                  {draftAnswer && <div className="qb-study-feedback" data-correct={draftAnswer.correct} aria-live="polite">
                    <p>{draftAnswer.correct ? <><Check size={16} /> 정답입니다.</> : <><X size={16} /> 정답 · {draftAnswer.expected}</>}</p>
                    <button type="button" ref={nextAnswer} className="qb-action qb-primary" onClick={() => confirmCard(draftAnswer.correct ? 'good' : 'again')} disabled={busy}>{index + 1 === queue.length ? '결과 보기' : '다음 카드'} <ArrowRight size={15} /></button>
                  </div>}
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
