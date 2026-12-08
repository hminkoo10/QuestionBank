'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, ChevronRight, ChevronUp, Clock3, Download, Expand, Eye, Flag, Medal, Minimize, Pause, Play, Radio, RotateCcw, Users, X } from 'lucide-react'
import { CardImage } from './FlashcardStudy.jsx'
import { reducedMotion } from './motion.js'
import './card-live.css'

const phaseLabels = { lobby: '참가 대기', question: '문제 진행 중', reveal: '정답 공개', ended: '종료' }

function readClock(room) {
  const offset = room?.serverTime ? Date.parse(room.serverTime) - Date.now() : 0
  return Number.isFinite(offset) ? offset : 0
}

const normalized = (value) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const percent = (part, whole) => whole ? Math.round((part / whole) * 100) : 0

function validCards(material) {
  const fronts = new Set()
  const backs = new Set()
  for (const card of material.cards ?? []) {
    const front = normalized(card.front)
    const back = normalized(card.back)
    if (!front || !back) continue
    fronts.add(front)
    backs.add(back)
  }
  return Math.min(fronts.size, backs.size)
}

// The moment, on the server's clock, the room next changes by itself: a question's time running
// out, or the next question opening after a reveal.
function nextChange(room) {
  const value = room?.phase === 'question' ? room.endsAt : room?.phase === 'reveal' ? room.nextAt : null
  const at = Date.parse(value ?? '')
  return Number.isFinite(at) ? at : null
}

function useNow(interval = 250) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const handle = window.setInterval(() => setNow(Date.now()), interval)
    return () => window.clearInterval(handle)
  }, [interval])
  return now
}

function Button({ primary, quiet, className = '', children, ...props }) {
  return <button type="button" className={['qb-live-button', primary && 'qb-live-primary', quiet && 'qb-live-quiet', className].filter(Boolean).join(' ')} {...props}>{children}</button>
}

function QuizImage({ value, alt }) {
  if (/^\/api\/classes\/[0-9a-f-]+\/materials\/[0-9a-f-]+\/live\/image\?/i.test(value ?? '')) {
    return <img className="qb-card-image" src={value} alt={alt} referrerPolicy="no-referrer" />
  }
  return <CardImage value={value} alt={alt} />
}

// A number that runs up to `to` (a score growing by what the last card added).
function CountUp({ from, to, delay = 350, duration = 900 }) {
  const [value, setValue] = useState(from)
  useEffect(() => {
    if (from === to || reducedMotion()) {
      setValue(to)
      return
    }
    setValue(from)
    let frame = 0
    let start = null
    const timer = window.setTimeout(() => {
      const step = (time) => {
        start ??= time
        const progress = Math.min(1, (time - start) / duration)
        setValue(Math.round(from + (to - from) * (1 - (1 - progress) ** 3)))
        if (progress < 1) frame = window.requestAnimationFrame(step)
      }
      frame = window.requestAnimationFrame(step)
    }, delay)
    return () => {
      window.clearTimeout(timer)
      window.cancelAnimationFrame(frame)
    }
  }, [from, to, delay, duration])
  return value
}

function LiveSetup({ material, pending, onCreate }) {
  const eligible = Math.min(50, validCards(material))
  const [seconds, setSeconds] = useState(20)
  const [questionCount, setQuestionCount] = useState(Math.min(10, eligible))
  const [autoAdvance, setAutoAdvance] = useState(true)
  const [revealSeconds, setRevealSeconds] = useState(5)
  const available = material.published && eligible >= 2

  return (
    <div className="qb-live-hero qb-live-enter">
      <div className="qb-live-orb"><Radio size={32} strokeWidth={1.8} aria-hidden="true" /></div>
      <h2>클래스 퀴즈 열기</h2>
      {available ? <>
        <p>학생이 참가하면 이 카드 세트로 함께 풀어 보세요.</p>
        <form className="qb-live-setup" onSubmit={(event) => {
          event.preventDefault()
          onCreate({ secondsPerQuestion: Number(seconds), questionCount: Number(questionCount), autoAdvance, revealSeconds: Number(revealSeconds) })
        }}>
          <label>문제 수<input type="number" min="1" max={eligible} required value={questionCount} onChange={(event) => setQuestionCount(event.target.value)} /></label>
          <label>문제당 제한 시간 (초)<input type="number" min="5" max="120" required value={seconds} onChange={(event) => setSeconds(event.target.value)} /></label>
          {autoAdvance && <label>정답 보여 주는 시간 (초)<input type="number" min="3" max="30" required value={revealSeconds} onChange={(event) => setRevealSeconds(event.target.value)} /></label>}
          <label className="qb-live-switch">
            <input type="checkbox" checked={autoAdvance} onChange={(event) => setAutoAdvance(event.target.checked)} />
            <span><strong>자동으로 다음 문제</strong><small>모두 답하거나 시간이 끝나면 정답을 보여 준 뒤 넘어가요</small></span>
          </label>
          <Button type="submit" primary disabled={!!pending}><Radio size={18} /> {pending ? '여는 중…' : '참가 대기실 열기'}</Button>
        </form>
      </> : <p>{!material.published ? '카드 세트를 게시하면 학생과 퀴즈를 열 수 있습니다.' : '앞면과 정답이 서로 다른 카드가 2개 이상 필요합니다.'}</p>}
    </div>
  )
}

// `host` is a teacher running the room. A teacher who did not open it may also join and play.
function LiveLobby({ room, host, canJoin, pending, onAction }) {
  const joined = !!room.me
  return (
    <div className="qb-live-hero qb-live-enter">
      <div className="qb-live-orb qb-live-orb-pulse"><Users size={31} strokeWidth={1.8} aria-hidden="true" /></div>
      <h2>{host ? '참가를 기다리는 중' : joined ? '참가했어요' : '퀴즈에 참가하세요'}</h2>
      <p>{host ? '학생에게 이 카드 세트에서 실시간 퀴즈를 열도록 안내해 주세요.' : joined ? '선생님이 퀴즈를 시작하면 첫 문제가 나타납니다.' : '같은 클래스 학생들과 실시간으로 암기카드를 풀어 보세요.'}</p>
      <div className="qb-live-lobby-meta">
        <span aria-live="polite"><Users size={17} /> {room.participantsCount}명 참가</span>
        <span><Flag size={16} /> {room.questionCount}문제</span>
        <span><Clock3 size={17} /> 문제당 {room.secondsPerQuestion}초</span>
        <span>{room.autoAdvance ? <Play size={15} /> : <Pause size={15} />} {room.autoAdvance ? `자동 진행 · 정답 ${room.revealSeconds}초` : '선생님이 넘겨요'}</span>
      </div>
      {host ? <div className="qb-live-lobby-actions">
        <Button primary disabled={!!pending} onClick={() => onAction('start')}><Play size={17} /> {pending === 'start' ? '시작 중…' : '퀴즈 시작'}</Button>
        {canJoin && <Button disabled={!!pending} onClick={() => onAction('join')}><ArrowRight size={18} /> {pending === 'join' ? '참가 중…' : '학생처럼 참가하기'}</Button>}
      </div> : !joined ? (
        <Button primary disabled={!!pending} onClick={() => onAction('join')}><ArrowRight size={18} /> {pending === 'join' ? '참가 중…' : '참가하기'}</Button>
      ) : <span className="qb-live-confirmed"><Check size={17} /> 참가 완료</span>}
      {!!room.participants?.length && <ul className="qb-live-roster" aria-label="참가한 사람">
        {room.participants.map((person) => <li key={person.id} className="qb-live-enter">{person.name}</li>)}
      </ul>}
    </div>
  )
}

function Timer({ room, clockOffset, onExpired }) {
  const time = useNow(250)
  const endsAt = Date.parse(room.endsAt ?? '')
  const seconds = Number.isFinite(endsAt) ? Math.max(0, Math.min(room.secondsPerQuestion, Math.ceil((endsAt - time - clockOffset) / 1000))) : 0
  const ratio = Math.min(1, seconds / room.secondsPerQuestion)

  useEffect(() => {
    if (!seconds) onExpired(true)
  }, [seconds, onExpired])

  return <div className={'qb-live-timer' + (seconds <= 5 ? ' qb-live-timer-short' : '')}>
    <span className="qb-live-timer-track" role="progressbar" aria-label="남은 시간" aria-valuemin={0} aria-valuemax={room.secondsPerQuestion} aria-valuenow={seconds}><span style={{ '--qb-live-time': ratio }} /></span>
    <span className="qb-live-time-label"><Clock3 size={17} /> {seconds}초</span>
  </div>
}

// 자동 진행: how long until the next question (or the results) opens.
function NextCountdown({ room, clockOffset }) {
  const now = useNow(200)
  const left = Math.max(0, Date.parse(room.nextAt) - now - clockOffset)
  const last = room.questionNumber >= room.questionCount
  return <div className="qb-live-next" role="timer" aria-live="off">
    <span className="qb-live-next-track"><span style={{ '--qb-live-next': Math.min(1, left / (room.revealSeconds * 1000)) }} /></span>
    <span>{last ? '최종 결과' : '다음 문제'}까지 {Math.ceil(left / 1000)}초</span>
  </div>
}

// The ranking. On a reveal (`animate`) each score runs up by what the card added, a +점 pops up
// beside it, and rows that changed place slide from where they were.
function Scoreboard({ room, user, final, animate = false }) {
  const ranked = room.participants ?? []
  const current = room.me
  const list = useRef(null)
  let board = ranked
  if (!final && ranked.length > 5) {
    board = ranked.slice(0, 5)
    const ownRow = ranked.find((person) => person.id === user?.id)
    if (ownRow && !board.includes(ownRow)) board = [...board, ownRow]
  }
  const shown = board.map((person) => person.id).join()

  useLayoutEffect(() => {
    if (!animate || reducedMotion() || !list.current) return
    const rows = [...list.current.children]
    const before = [...board].sort((a, b) => a.previousRank - b.previousRank || board.indexOf(a) - board.indexOf(b)).map((person) => person.id)
    rows.forEach((row, index) => {
      const from = before.indexOf(row.dataset.id)
      if (from < 0 || from === index || !rows[from]) return
      row.animate([{ transform: `translateY(${rows[from].offsetTop - row.offsetTop}px)` }, { transform: 'none' }],
        { duration: 650, delay: 1100, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'backwards' })
    })
    // Only when the reveal first shows; later polls redraw the same board.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, shown])

  if (!ranked.length && !current) return null
  const heading = final ? '최종 순위' : room.phase === 'reveal' ? `${room.questionNumber}번 문제까지 순위` : '실시간 순위'
  return (
    <section className={'qb-live-board' + (final ? ' qb-live-board-final' : '')} aria-label={heading}>
      <div className="qb-live-board-heading"><h3><Medal size={20} /> {heading}</h3>
        {current && <span className="qb-live-my-score">내 점수 <strong><CountUp from={animate ? current.score - current.gained : current.score} to={current.score} />점</strong>{current.rank ? ' · ' + current.rank + '위' : ''}</span>}
      </div>
      {!!board.length && <ol ref={list}>
        {board.map((person) => {
          const moved = animate ? person.previousRank - person.rank : 0
          return <li key={person.id} data-id={person.id} className={[person.id === user?.id && 'qb-live-board-self', final && person.rank <= 3 && 'qb-live-podium-' + person.rank].filter(Boolean).join(' ') || undefined}>
            <span className="qb-live-rank">{person.rank ?? '—'}</span>
            <span className="qb-live-board-name">{person.name}{person.id === user?.id && ' (나)'}
              {moved > 0 && <span className="qb-live-move qb-live-move-up" aria-label={`${moved}계단 올라감`}><ChevronUp size={14} />{moved}</span>}
              {moved < 0 && <span className="qb-live-move qb-live-move-down" aria-label={`${-moved}계단 내려감`}><ChevronDown size={14} />{-moved}</span>}
            </span>
            <span className="qb-live-board-score">
              {animate && person.gained > 0 && <span className="qb-live-gain" aria-hidden="true">+{person.gained}</span>}
              <strong><CountUp from={animate ? person.score - person.gained : person.score} to={person.score} />점</strong>
            </span>
          </li>
        })}
      </ol>}
    </section>
  )
}

function RevealSummary({ room, manage, ownAnswer, ownCorrect, correctText }) {
  const stats = room.question.stats
  const gained = room.me?.gained ?? 0
  const rate = percent(stats?.correct ?? 0, stats?.participants ?? 0)
  return <div className="qb-live-reveal">
    {!manage && room.me && <div className={'qb-live-verdict ' + (ownCorrect ? 'qb-live-verdict-right' : 'qb-live-verdict-wrong')} role="status">
      {ownCorrect ? <><Check size={22} /> <strong>정답이에요!</strong>{gained > 0 && <span className="qb-live-gain-big">+{gained}점</span>}</>
        : <><X size={22} /> <strong>{ownAnswer ? '아쉬워요' : '시간이 끝났어요'}</strong><span>정답은 <b>{correctText}</b></span></>}
    </div>}
    {stats && <div className="qb-live-stats">
      <span className="qb-live-rate"><strong>{rate}%</strong> 정답률</span>
      <span className="qb-live-rate-bar" aria-hidden="true"><span style={{ '--qb-live-rate': rate / 100 }} /></span>
      <span>{stats.correct}명 정답 · {stats.answered}/{stats.participants}명 응답</span>
    </div>}
  </div>
}

function LiveQuestion({ room, user, manage, pending, clockOffset, onAction, onAnswer }) {
  const question = room.question
  const active = room.phase === 'question'
  const [expired, setExpired] = useState(false)
  const ownAnswer = question?.myAnswerChoiceId
  const allowed = active && !expired && !manage && !!room.me && !ownAnswer
  const locked = !allowed || !!pending
  const ownCorrect = !!ownAnswer && ownAnswer === question?.correctChoiceId
  const index = room.questionNumber - 1

  useEffect(() => {
    if (locked || !question) return
    function shortcut(event) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
      const choiceIndex = Number(event.key) - 1
      if (!/^[1-9]$/.test(event.key) || !question.choices[choiceIndex]) return
      event.preventDefault()
      onAnswer(question.choices[choiceIndex].id)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [locked, onAnswer, question])

  if (!question || (!manage && !room.me)) return (
    <div className="qb-live-hero qb-live-enter">
      <div className="qb-live-orb"><Clock3 size={30} /></div>
      <h2>이미 퀴즈가 시작됐어요</h2>
      <p>다음 퀴즈의 대기실이 열리면 참가할 수 있습니다.</p>
    </div>
  )

  const correctText = question.choices.find((choice) => choice.id === question.correctChoiceId)?.text
  const answered = question.stats?.answered ?? 0
  return (
    <div className="qb-live-round qb-live-enter">
      <div className="qb-live-round-top">
        <strong>{room.questionNumber} / {room.questionCount} 문제</strong>
        <span><Users size={16} /> {room.answersCount} / {room.participantsCount}명 응답</span>
      </div>
      {active ? <Timer room={room} clockOffset={clockOffset} onExpired={setExpired} />
        : room.nextAt ? <NextCountdown room={room} clockOffset={clockOffset} /> : null}
      <div className="qb-live-prompt">
        {question.promptImage && <QuizImage value={question.promptImage} alt="문제 이미지" />}
        <h2>{question.prompt}</h2>
      </div>
      {!active && <RevealSummary room={room} manage={manage} ownAnswer={ownAnswer} ownCorrect={ownCorrect} correctText={correctText} />}
      <div className="qb-live-choices" aria-label="답안 보기">
        {question.choices.map((choice, choiceIndex) => {
          const selected = ownAnswer === choice.id
          const correct = !active && question.correctChoiceId === choice.id
          const wrong = !active && selected && !correct
          const share = answered ? (choice.picks ?? 0) / answered : 0
          const content = <>
            <span className="qb-live-choice-key" aria-hidden="true">{choiceIndex + 1}</span>
            <span className="qb-live-choice-text">{choice.image && <QuizImage value={choice.image} alt="답안 이미지" />}{choice.text}</span>
            {correct ? <Check className="qb-live-choice-mark" size={21} aria-label="정답" /> : selected ? <span className="qb-live-choice-mark">{wrong ? '내 답' : '제출'}</span> : null}
            {!active && choice.picks !== null && <span className="qb-live-choice-share">
              <span className="qb-live-choice-share-bar" aria-hidden="true"><span style={{ '--qb-live-share': share }} /></span>
              <span>{choice.picks}명</span>
            </span>}
          </>
          const className = ['qb-live-choice', correct && 'qb-live-choice-correct', selected && 'qb-live-choice-selected', wrong && 'qb-live-choice-wrong'].filter(Boolean).join(' ')
          return manage || !active
            ? <div className={className} key={choice.id}>{content}</div>
            : <button type="button" key={choice.id} className={className} aria-keyshortcuts={String(choiceIndex + 1)} aria-pressed={selected} disabled={locked} onClick={() => onAnswer(choice.id)}>{content}</button>
        })}
      </div>
      {manage && <div className="qb-live-round-actions">
        {active ? <Button primary disabled={!!pending} onClick={() => onAction('reveal', { questionIndex: index })}><Eye size={17} /> 정답 공개</Button> :
          <Button primary disabled={!!pending} onClick={() => onAction('advance', { questionIndex: index })}>{room.questionNumber >= room.questionCount ? '최종 결과 보기' : room.nextAt ? '바로 다음 문제' : '다음 문제'} <ArrowRight size={18} /></Button>}
      </div>}
      {!manage && active && <p className="qb-live-round-note" role="status">{ownAnswer ? '답안을 제출했어요. 모두 답하면 바로 정답이 나와요.' : expired ? '시간이 끝났어요. 정답을 기다려 주세요.' : '보기 번호를 눌러 답을 고를 수 있어요.'}</p>}
      <Scoreboard room={room} user={user} animate={!active} />
    </div>
  )
}

async function downloadWordList(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(40_000) })
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || '단어장을 만들지 못했어요.')
  if (!response.headers.get('content-type')?.startsWith('application/pdf')) throw new Error('PDF 파일을 받지 못했어요.')
  const encoded = (response.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  const link = document.createElement('a')
  const objectUrl = URL.createObjectURL(await response.blob())
  link.href = objectUrl
  link.download = encoded ? decodeURIComponent(encoded) : '틀린 단어장.pdf'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

// The finished room: the final ranking, 정답률 overall and per question, and the 틀린 단어 to go over
// (as a PDF 단어장, or studied at once on the deck page).
function LiveResults({ room, material, user, manage, base, notify, onNewRoom, onStudy }) {
  const [exporting, setExporting] = useState(false)
  const review = room.review ?? []
  const me = room.me
  const people = room.participantsCount
  const missed = me ? review.filter((item) => !item.myCorrect) : []
  const hardest = review.filter((item) => item.correct < people).sort((a, b) => a.correct - b.correct || a.number - b.number)
  const classRate = percent(review.reduce((sum, item) => sum + item.correct, 0), people * review.length)
  const words = me ? missed : manage ? hardest : []
  const studyIds = (() => {
    const wanted = new Set(words.map((item) => normalized(item.prompt) + '\u0000' + normalized(item.answer)))
    return (material.cards ?? []).filter((card) => card.id && wanted.has(normalized(card.front) + '\u0000' + normalized(card.back))).map((card) => card.id)
  })()

  async function exportWords() {
    setExporting(true)
    try {
      await downloadWordList(`${base}/wordlist?roomId=${encodeURIComponent(room.id)}`)
    } catch (error) {
      notify?.(error.name === 'TimeoutError' ? '단어장을 만드는 데 시간이 너무 걸렸어요. 다시 시도해 주세요.' : error.message, 'error')
    } finally {
      setExporting(false)
    }
  }

  return <div className="qb-live-finish qb-live-enter">
    <div className="qb-live-hero">
      <div className="qb-live-orb"><Medal size={34} strokeWidth={1.7} /></div>
      <h2>퀴즈가 끝났어요</h2>
      {me ? <div className="qb-live-result-stats">
        <span><strong>{me.rank}위</strong>순위</span>
        <span><strong>{me.score}점</strong>점수</span>
        <span><strong>{percent(me.correctAnswers, review.length)}%</strong>내 정답률 ({me.correctAnswers}/{review.length})</span>
      </div> : review.length > 0 && <div className="qb-live-result-stats">
        <span><strong>{people}명</strong>참가</span>
        <span><strong>{review.length}문제</strong>출제</span>
        <span><strong>{classRate}%</strong>전체 정답률</span>
      </div>}
      {manage && <Button primary onClick={onNewRoom}><RotateCcw size={17} /> 새 퀴즈 열기</Button>}
    </div>
    <Scoreboard room={room} user={user} final />
    {(me || manage) && review.length > 0 && <section className="qb-live-words" aria-labelledby="qb-live-words-title">
      <div className="qb-live-board-heading">
        <h3 id="qb-live-words-title">{me ? `틀린 단어 ${missed.length}개` : `많이 틀린 단어 ${hardest.length}개`}</h3>
        {words.length > 0 && <div className="qb-live-words-actions">
          {onStudy && studyIds.length > 0 && <Button onClick={() => onStudy(studyIds)}><BookOpen size={16} /> {me ? '틀린 단어 학습하기' : '이 단어로 학습하기'}</Button>}
          <Button primary disabled={exporting} onClick={exportWords}><Download size={16} /> {exporting ? 'PDF 만드는 중…' : 'PDF 단어장으로 내보내기'}</Button>
        </div>}
      </div>
      {words.length ? <ul className="qb-live-word-list">
        {words.map((item) => <li key={item.number}>
          <span className="qb-live-word-front">{item.prompt || (item.hasImage ? '(그림)' : '')}</span>
          <span className="qb-live-word-back">{item.answer}</span>
          {me ? <span className="qb-live-word-mine">{item.myChoice ? <>내 답 <s>{item.myChoice}</s></> : '응답하지 않음'}</span>
            : <span className="qb-live-word-mine">정답률 {percent(item.correct, people)}% · {item.correct}/{people}명</span>}
        </li>)}
      </ul> : <p className="qb-live-words-done"><Check size={18} /> {me ? '모든 문제를 맞혔어요!' : '모든 학생이 모든 문제를 맞혔어요.'}</p>}
    </section>}
    {review.length > 0 && <section className="qb-live-per-question" aria-labelledby="qb-live-rates-title">
      <div className="qb-live-board-heading"><h3 id="qb-live-rates-title">문제별 정답률</h3>
        <span className="qb-live-my-score">전체 <strong>{classRate}%</strong></span></div>
      <ol>
        {review.map((item) => {
          const rate = percent(item.correct, people)
          return <li key={item.number}>
            <span className="qb-live-rank">{item.number}</span>
            <span className="qb-live-question-word"><b>{item.prompt || (item.hasImage ? '(그림)' : '')}</b> <span>{item.answer}</span></span>
            <span className="qb-live-question-rate">
              <span className="qb-live-rate-bar" aria-hidden="true"><span style={{ '--qb-live-rate': rate / 100 }} /></span>
              <strong>{rate}%</strong>
              {me && <span className={'qb-live-mark ' + (item.myCorrect ? 'qb-live-mark-right' : 'qb-live-mark-wrong')} aria-label={item.myCorrect ? '맞힘' : '틀림'}>{item.myCorrect ? <Check size={14} /> : <X size={14} />}</span>}
            </span>
          </li>
        })}
      </ol>
    </section>}
  </div>
}

export default function CardLive({ material, route, api, manage, user, notify, onExit, onStudy }) {
  const base = route + '/live'
  const [room, setRoom] = useState(null)
  const [loaded, setLoaded] = useState(false)
  const [setup, setSetup] = useState(false)
  const [error, setError] = useState('')
  const [connectionLost, setConnectionLost] = useState(false)
  const [pending, setPending] = useState(null)
  const [clockOffset, setClockOffset] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenEnabled, setFullscreenEnabled] = useState(false)
  const stageRef = useRef(null)
  const mutation = useRef(false)
  const version = useRef(0)
  const actionAbort = useRef(null)
  const isMounted = useRef(false)
  // When the room next changes by itself (on this device's clock), so the screen asks right then.
  const due = useRef(null)

  function receive(data) {
    const offset = readClock(data.room)
    const at = nextChange(data.room)
    due.current = at === null ? null : at - offset
    setRoom(data.room)
    setClockOffset(offset)
    setLoaded(true)
    setConnectionLost(false)
  }

  useEffect(() => {
    isMounted.current = true
    stageRef.current?.focus({ preventScroll: true })
    setFullscreenEnabled(document.fullscreenEnabled)
    function fullscreenChanged() {
      setFullscreen(document.fullscreenElement === stageRef.current)
    }
    document.addEventListener('fullscreenchange', fullscreenChanged)
    return () => {
      isMounted.current = false
      actionAbort.current?.abort()
      document.removeEventListener('fullscreenchange', fullscreenChanged)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let timeout
    async function poll() {
      window.clearTimeout(timeout)
      if (controller.signal.aborted) return
      const observedVersion = version.current
      let ended = false
      try {
        if (!mutation.current) {
          const data = await api(base, { signal: controller.signal })
          if (!controller.signal.aborted && !mutation.current && version.current === observedVersion) {
            receive(data)
            ended = data.room?.phase === 'ended'
          }
        }
      } catch {
        if (!controller.signal.aborted && version.current === observedVersion) setConnectionLost(true)
      } finally {
        if (!controller.signal.aborted) {
          let delay = document.hidden ? 3500 : ended ? 2500 : 1000
          if (!document.hidden && due.current !== null) delay = Math.max(150, Math.min(delay, due.current - Date.now() + 150))
          timeout = window.setTimeout(poll, delay)
        }
      }
    }
    poll()
    return () => {
      controller.abort()
      window.clearTimeout(timeout)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, base])

  async function perform(action, extra = {}) {
    if (mutation.current) return
    mutation.current = true
    version.current += 1
    const controller = new AbortController()
    actionAbort.current = controller
    setError('')
    setPending(action)
    try {
      const endpoint = action === 'create' ? base : base + '/' + action
      const body = action === 'create' ? extra : { roomId: room.id, ...extra }
      const data = await api(endpoint, { method: 'POST', body, signal: controller.signal })
      if (!isMounted.current || controller.signal.aborted) return
      receive(data)
      setSetup(false)
    } catch (error) {
      if (!controller.signal.aborted && isMounted.current) setError(error.message)
    } finally {
      mutation.current = false
      version.current += 1
      if (!controller.signal.aborted && isMounted.current) setPending(null)
    }
  }

  async function toggleFullscreen() {
    try {
      if (fullscreen) await document.exitFullscreen()
      else await stageRef.current?.requestFullscreen()
    } catch {
      notify?.('전체 화면을 열 수 없습니다.', 'error')
    }
  }

  function end() {
    if (window.confirm('퀴즈를 종료하고 지금까지의 결과를 볼까요?')) perform('end')
  }

  const phase = setup ? null : room?.phase
  // A teacher who joined a room as a player sees the student screens; the rest run the room.
  const host = manage && !room?.me
  const running = ['lobby', 'question', 'reveal'].includes(phase)
  return (
    <section className="qb-live" aria-label="실시간 암기카드 퀴즈" ref={stageRef} tabIndex={-1}>
      <header className="qb-live-top">
        <Button quiet onClick={onExit}><ArrowLeft size={17} /> 자료로 돌아가기</Button>
        <div className="qb-live-top-actions">
          {host && running && <Button quiet disabled={!!pending} aria-pressed={room.autoAdvance} onClick={() => perform('auto', { on: !room.autoAdvance })}
            title={room.autoAdvance ? '정답을 보여 준 뒤 직접 넘기기' : '정답을 보여 준 뒤 자동으로 넘어가기'}>
            {room.autoAdvance ? <><Pause size={16} /> 자동 진행 멈추기</> : <><Play size={16} /> 자동 진행</>}
          </Button>}
          {manage && running && <Button quiet disabled={!!pending} onClick={end}><Flag size={16} /> 퀴즈 종료</Button>}
          {fullscreenEnabled && <Button quiet onClick={toggleFullscreen} aria-label={fullscreen ? '전체 화면 닫기' : '전체 화면'} title={fullscreen ? '전체 화면 닫기' : '전체 화면'}>{fullscreen ? <Minimize size={18} /> : <Expand size={18} />}</Button>}
        </div>
      </header>
      <div className="qb-live-title">
        <span><Radio size={16} /> 실시간 퀴즈 <ChevronRight size={14} /> {material.title}</span>
        {phase && <span className={'qb-live-phase qb-live-phase-' + phase}>{phaseLabels[phase]}</span>}
      </div>
      {connectionLost && <p className="qb-live-message" role="status">연결을 다시 확인하고 있습니다.</p>}
      {error && <p className="qb-live-message qb-live-error" role="alert">{error}</p>}
      {!loaded ? <div className="qb-live-wait" aria-live="polite">대기실을 확인하는 중…</div>
        : !phase ? manage ? <LiveSetup material={material} pending={pending} onCreate={(data) => perform('create', data)} /> :
          <div className="qb-live-hero qb-live-enter"><div className="qb-live-orb"><Radio size={33} /></div><h2>열린 실시간 퀴즈가 없어요</h2><p>선생님이 대기실을 열면 여기에 나타납니다.</p></div>
        : phase === 'lobby' ? <LiveLobby room={room} host={host} canJoin={manage && !room.hostedByMe} pending={pending} onAction={perform} />
          : phase === 'ended' ? <LiveResults room={room} material={material} user={user} manage={manage} base={base} notify={notify} onNewRoom={() => setSetup(true)} onStudy={onStudy} />
            : <LiveQuestion key={room.id + ':' + room.questionNumber + ':' + phase} room={room} user={user} manage={host} pending={pending} clockOffset={clockOffset} onAction={perform} onAnswer={(choiceId) => perform('answer', { questionId: room.question.id, choiceId })} />}
    </section>
  )
}
