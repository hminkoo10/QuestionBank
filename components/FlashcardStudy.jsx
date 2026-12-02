'use client'

import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Brain, Check, CircleHelp, CornerUpLeft, Headphones, Keyboard, Layers3, RotateCcw, Shuffle, SpellCheck, Volume2 } from 'lucide-react'

const modes = [
  ['flip', '카드', Layers3, '카드를 뒤집으며 뜻을 확인해요.'],
  ['multiple', '선택 퀴즈', CircleHelp, '보기에서 정답을 골라요.'],
  ['write', '주관식', Keyboard, '기억나는 답을 직접 입력해요.'],
  ['match', '짝 맞추기', Shuffle, '앞면과 뒷면을 연결해요.'],
  ['spell', '철자 배열', SpellCheck, '글자 순서를 맞춰 답을 완성해요.'],
  ['listen', '듣고 쓰기', Headphones, '발음을 듣고 앞면의 단어를 입력해요.'],
  ['review', '복습', RotateCcw, '오늘 복습할 카드를 다시 봐요.'],
  ['test', '테스트', Check, '마지막에 전체 결과를 확인해요.'],
]

const ratings = [
  ['again', '다시'],
  ['hard', '어려움'],
  ['good', '기억함'],
  ['easy', '쉬움'],
]

const supportsChoice = (cards) => new Set(cards.map((card) => normalize(card.back))).size > 1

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

export default function FlashcardStudy({ material, progress, saveResult, notify, onExit, preview }) {
  const cards = material.cards ?? []
  const progressByCard = new Map(progress.map((item) => [item.cardId, item]))
  const dueCount = cards.filter((card) => {
    const item = progressByCard.get(card.id)
    return !item?.dueAt || new Date(item.dueAt) <= new Date()
  }).length
  const reviewed = cards.filter((card) => progressByCard.has(card.id)).length
  const [mode, setMode] = useState(null)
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

  const current = queue[index]
  const finished = mode && (mode === 'match' ? matched.length === queue.length : index >= queue.length)
  const flipMode = mode === 'flip' || mode === 'review'
  const activeMode = modes.find(([key]) => key === mode)

  useEffect(() => () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }, [])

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

  function start(nextMode, subset) {
    const eligible = subset ?? (nextMode === 'review'
      ? cards.filter((card) => {
          const item = progressByCard.get(card.id)
          return !item?.dueAt || new Date(item.dueAt) <= new Date()
        })
      : cards)
    const items = ['test', 'match', 'multiple'].includes(nextMode) ? shuffled(eligible) : eligible
    setQueue(items)
    setMode(nextMode)
    setResults([])
    setIndex(0)
    setMatched([])
    setSelected(null)
    setWrongPair(null)
    setMatchOptions(nextMode === 'match' ? shuffled(items.slice(0, 5)) : [])
    prepareCard(items[0], nextMode)
  }

  async function confirmCard(result, answer = draftAnswer) {
    if (!current || busy) return
    setBusy(true)
    try {
      if (!preview) await saveResult(current.id, mode, result)
      setResults([...results, { card: current, correct: ['good', 'easy'].includes(result), answer: answer?.value }])
      setIndex(index + 1)
      prepareCard(queue[index + 1], mode)
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  function submitAnswer(value) {
    if (busy || draftAnswer || !current) return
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
    if (busy || !selected || matched.includes(card.id)) return
    if (normalize(card.back) !== normalize(selected.back)) {
      setWrongPair(card.id)
      return
    }
    setBusy(true)
    try {
      if (!preview) await saveResult(selected.id, mode, 'good')
      const nextMatched = [...matched, selected.id]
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
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!flipMode || !current || finished || busy) return
    function handleKey(event) {
      if (['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return
      if (event.code === 'Space') {
        event.preventDefault()
        setFlipped((value) => !value)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [flipMode, current, finished, busy])

  return (
    <section className="qb-study" aria-label="암기카드 학습">
      <div className="qb-section-actions">
        <button type="button" className="qb-action" onClick={() => mode ? setMode(null) : onExit()} disabled={busy}>
          <ArrowLeft size={16} /> {mode ? '학습 모드' : '자료로 돌아가기'}
        </button>
        {preview && <span className="qb-small-tag">교사 미리보기</span>}
      </div>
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
          {!!cards.length && (
            <div className="qb-study-modes">
              {modes.map(([key, label, Icon, description]) => {
                const disabled = (key === 'review' && !dueCount)
                  || (key === 'multiple' && !supportsChoice(cards))
                  || (key === 'match' && cards.length < 2)
                return <button type="button" key={key} onClick={() => start(key)} disabled={disabled}>
                  <Icon size={20} />
                  <strong>{label}</strong>
                  <span>{description}</span>
                </button>
              })}
            </div>
          )}
          {!cards.length && <p className="qb-empty">아직 학습할 카드가 없습니다.</p>}
        </>
      ) : (
        <>
          <div className="qb-study-progress">
            <div><strong>{activeMode?.[1]}</strong><span>{mode === 'match' ? matched.length : Math.min(index + 1, queue.length)} / {queue.length}</span></div>
            <progress aria-label="학습 진도" max={queue.length || 1} value={mode === 'match' ? matched.length : index} />
          </div>
          {finished ? (
            <div className="qb-study-result">
              <div className="qb-study-emblem"><Check size={28} /></div>
              <h2>학습 완료</h2>
              <p>{results.filter((result) => result.correct).length} / {queue.length}개를 맞혔어요.</p>
              {results.some((result) => !result.correct) && (
                <ul>
                  {results.filter((result) => !result.correct).map(({ card, answer }) => (
                    <li key={card.id}><strong>{card.front}</strong><span>{card.back}{answer ? ' · 내 답안 ' + answer : ''}</span></li>
                  ))}
                </ul>
              )}
              <div className="qb-section-actions">
                <button type="button" className="qb-action" onClick={() => setMode(null)}>모드 선택</button>
                {results.some((result) => !result.correct) && <button type="button" className="qb-action qb-primary" onClick={() => start(mode, results.filter((result) => !result.correct).map(({ card }) => card))}>틀린 카드 다시 학습</button>}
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
              <button type="button" className={'qb-flashcard' + (flipped ? ' qb-flashcard-back' : '')} onClick={() => setFlipped(!flipped)}>
                <span>{flipped ? '뒷면' : '앞면'}</span>
                <CardImage value={flipped ? current.backImage : current.frontImage} alt={flipped ? '뒷면 자료 이미지' : '앞면 자료 이미지'} />
                <strong>{flipped ? current.back : current.front}</strong>
                <small>클릭하거나 스페이스 키를 눌러 뒤집기</small>
              </button>
              <div className="qb-study-ratings">
                <button type="button" className="qb-action" onClick={() => speakCard(current, notify)}><Volume2 size={17} /> 발음</button>
                {ratings.map(([result, label]) => (
                  <button type="button" className={'qb-action' + (result === 'good' ? ' qb-primary' : '')} key={result} onClick={() => confirmCard(result)} disabled={!flipped || busy}>{label}</button>
                ))}
              </div>
            </>
          ) : (
            <form className="qb-study-prompt" onSubmit={(event) => { event.preventDefault(); submitAnswer(mode === 'spell' ? picked.map((letter) => letter.value).join('') : input) }}>
              {mode === 'listen' ? <button type="button" className="qb-action qb-primary" onClick={() => speakCard(current, notify)}><Volume2 size={18} /> 발음 듣기</button> : <>
                <CardImage value={current.frontImage} alt="문제 이미지" />
                <h3>{current.front}</h3>
              </>}
              {mode === 'multiple' ? <div className="qb-study-choices">
                {choices.map((choice) => (
                  <button key={choice} type="button" className="qb-action" aria-pressed={draftAnswer?.value === choice} onClick={() => submitAnswer(choice)} disabled={!!draftAnswer || busy}>{choice}</button>
                ))}
              </div> : mode === 'spell' ? <>
                <div className="qb-spell-answer" aria-live="polite">{picked.length ? picked.map(({ value }) => value).join('') : '글자를 차례대로 선택하세요'}</div>
                <div className="qb-spell-letters">
                  {letters.map((letter) => <button key={letter.position} type="button" disabled={!!draftAnswer || busy || picked.includes(letter)} className="qb-action" onClick={() => setPicked([...picked, letter])}>{letter.value === ' ' ? '␣' : letter.value}</button>)}
                  <button type="button" className="qb-action" disabled={!picked.length || !!draftAnswer || busy} onClick={() => setPicked(picked.slice(0, -1))}><CornerUpLeft size={15} /> 지우기</button>
                </div>
                <button type="submit" className="qb-action qb-primary" disabled={!picked.length || !!draftAnswer || busy}>채점</button>
              </> : <>
                <label className="qb-visually-hidden" htmlFor="qb-study-answer">답안 입력</label>
                <input id="qb-study-answer" key={current.id} className="qb-input" autoComplete="off" placeholder="답을 입력하세요" value={input} onChange={(event) => setInput(event.target.value)} disabled={!!draftAnswer || busy} />
                <button type="submit" className="qb-action qb-primary" disabled={!input.trim() || !!draftAnswer || busy}>{mode === 'test' ? '답안 제출' : '채점'}</button>
              </>}
              {draftAnswer && <div className="qb-study-feedback" aria-live="polite">
                <p>{draftAnswer.correct ? '정답입니다.' : '정답 · ' + draftAnswer.expected}</p>
                <button type="button" className="qb-action qb-primary" onClick={() => confirmCard(draftAnswer.correct ? 'good' : 'again')} disabled={busy}>{index + 1 === queue.length ? '결과 보기' : '다음 카드'} <ArrowRight size={15} /></button>
              </div>}
            </form>
          )}
        </>
      )}
    </section>
  )
}
