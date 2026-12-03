'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronRight, Clock3, Expand, Eye, Flag, Medal, Minimize, Play, Radio, RotateCcw, Users } from 'lucide-react'
import { CardImage } from './FlashcardStudy.jsx'
import './card-live.css'

const phaseLabels = { lobby: '참가 대기', question: '문제 진행 중', reveal: '정답 공개', ended: '종료' }

function readClock(room) {
  const offset = room?.serverTime ? Date.parse(room.serverTime) - Date.now() : 0
  return Number.isFinite(offset) ? offset : 0
}

function validCards(material) {
  const normalized = (value) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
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

function Button({ primary, quiet, className = '', children, ...props }) {
  return <button type="button" className={['qb-live-button', primary && 'qb-live-primary', quiet && 'qb-live-quiet', className].filter(Boolean).join(' ')} {...props}>{children}</button>
}

function QuizImage({ value, alt }) {
  if (/^\/api\/classes\/[0-9a-f-]+\/materials\/[0-9a-f-]+\/live\/image\?/i.test(value ?? '')) {
    return <img className="qb-card-image" src={value} alt={alt} referrerPolicy="no-referrer" />
  }
  return <CardImage value={value} alt={alt} />
}

function LiveSetup({ material, pending, onCreate }) {
  const eligible = Math.min(50, validCards(material))
  const [seconds, setSeconds] = useState(20)
  const [questionCount, setQuestionCount] = useState(Math.min(10, eligible))
  const available = material.published && eligible >= 2

  return (
    <div className="qb-live-hero qb-live-enter">
      <div className="qb-live-orb"><Radio size={32} strokeWidth={1.8} aria-hidden="true" /></div>
      <h2>클래스 퀴즈 열기</h2>
      {available ? <>
        <p>학생이 참가하면 이 카드 세트로 함께 풀어 보세요.</p>
        <form className="qb-live-setup" onSubmit={(event) => {
          event.preventDefault()
          onCreate({ secondsPerQuestion: Number(seconds), questionCount: Number(questionCount) })
        }}>
          <label>문제 수<input type="number" min="1" max={eligible} required value={questionCount} onChange={(event) => setQuestionCount(event.target.value)} /></label>
          <label>문제당 제한 시간 (초)<input type="number" min="5" max="120" required value={seconds} onChange={(event) => setSeconds(event.target.value)} /></label>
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
      </div>
      {host ? <div className="qb-live-lobby-actions">
        <Button primary disabled={!!pending} onClick={() => onAction('start')}><Play size={17} /> {pending === 'start' ? '시작 중…' : '퀴즈 시작'}</Button>
        {canJoin && <Button disabled={!!pending} onClick={() => onAction('join')}><ArrowRight size={18} /> {pending === 'join' ? '참가 중…' : '학생처럼 참가하기'}</Button>}
      </div> : !joined ? (
        <Button primary disabled={!!pending} onClick={() => onAction('join')}><ArrowRight size={18} /> {pending === 'join' ? '참가 중…' : '참가하기'}</Button>
      ) : <span className="qb-live-confirmed"><Check size={17} /> 참가 완료</span>}
      {host && !!room.participants?.length && <ul className="qb-live-roster" aria-label="참가 학생">
        {room.participants.map((person) => <li key={person.id}>{person.name}</li>)}
      </ul>}
    </div>
  )
}

function Timer({ room, clockOffset, onExpired }) {
  const [time, setTime] = useState(Date.now)
  const endsAt = Date.parse(room.endsAt ?? '')
  const seconds = Number.isFinite(endsAt) ? Math.max(0, Math.min(room.secondsPerQuestion, Math.ceil((endsAt - time - clockOffset) / 1000))) : 0
  const ratio = Math.min(1, seconds / room.secondsPerQuestion)

  useEffect(() => {
    const handle = window.setInterval(() => setTime(Date.now()), 250)
    return () => window.clearInterval(handle)
  }, [])

  useEffect(() => {
    if (!seconds) onExpired(true)
  }, [seconds, onExpired])

  return <div className={'qb-live-timer' + (seconds <= 5 ? ' qb-live-timer-short' : '')}>
    <span className="qb-live-timer-track" role="progressbar" aria-label="남은 시간" aria-valuemin={0} aria-valuemax={room.secondsPerQuestion} aria-valuenow={seconds}><span style={{ '--qb-live-time': ratio }} /></span>
    <span className="qb-live-time-label"><Clock3 size={17} /> {seconds}초</span>
  </div>
}

function Scoreboard({ room, user, final }) {
  const ranked = [...(room.participants ?? [])].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
  const current = room.me
  if (!ranked.length && !current) return null
  let board = ranked
  if (!final && ranked.length > 5) {
    board = ranked.slice(0, 5)
    const ownRow = ranked.find((person) => person.id === user?.id)
    if (ownRow && !board.includes(ownRow)) board = [...board, ownRow]
  }
  return (
    <section className="qb-live-board" aria-label={final ? '최종 순위' : '현재 순위'}>
      <div className="qb-live-board-heading"><h3><Medal size={20} /> {final ? '최종 순위' : '현재 순위'}</h3>
        {current && <span className="qb-live-my-score">내 점수 <strong>{current.score}점</strong>{current.rank ? ' · ' + current.rank + '위' : ''}</span>}
      </div>
      {!!board.length && <ol>
        {board.map((person) => <li key={person.id} className={person.id === user?.id ? 'qb-live-board-self' : undefined}>
          <span className="qb-live-rank">{person.rank ?? '—'}</span><span>{person.name}{person.id === user?.id && ' (나)'}</span><strong>{person.score}점</strong>
        </li>)}
      </ol>}
    </section>
  )
}

function LiveQuestion({ room, user, manage, pending, clockOffset, onAction, onAnswer }) {
  const question = room.question
  const active = room.phase === 'question'
  const [expired, setExpired] = useState(false)
  const ownAnswer = question?.myAnswerChoiceId
  const allowed = active && !expired && !manage && !!room.me && !ownAnswer
  const locked = !allowed || !!pending
  const ownCorrect = ownAnswer && ownAnswer === question?.correctChoiceId

  useEffect(() => {
    if (locked || !question) return
    function shortcut(event) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
      const index = Number(event.key) - 1
      if (!/^[1-9]$/.test(event.key) || !question.choices[index]) return
      event.preventDefault()
      onAnswer(question.choices[index].id)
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

  return (
    <div className="qb-live-round qb-live-enter">
      <div className="qb-live-round-top">
        <strong>{room.questionNumber} / {room.questionCount} 문제</strong>
        <span><Users size={16} /> {room.answersCount} / {room.participantsCount}명 응답</span>
      </div>
      {active ? <Timer room={room} clockOffset={clockOffset} onExpired={setExpired} /> : <div className="qb-live-reveal-text" role="status">
        <Check size={16} /> {manage ? '정답을 공개했습니다.' : ownCorrect ? '정답이에요!' : ownAnswer ? '정답을 확인해 보세요.' : '이번 문제에는 응답하지 않았어요.'}
      </div>}
      <div className="qb-live-prompt">
        {question.promptImage && <QuizImage value={question.promptImage} alt="문제 이미지" />}
        <h2>{question.prompt}</h2>
      </div>
      <div className="qb-live-choices" aria-label="답안 보기">
        {question.choices.map((choice, index) => {
          const selected = ownAnswer === choice.id
          const correct = !active && question.correctChoiceId === choice.id
          const wrong = !active && selected && !correct
          const content = <>
            <span className="qb-live-choice-key" aria-hidden="true">{index + 1}</span>
            <span className="qb-live-choice-text">{choice.image && <QuizImage value={choice.image} alt="답안 이미지" />}{choice.text}</span>
            {correct ? <Check className="qb-live-choice-mark" size={21} aria-label="정답" /> : selected ? <span className="qb-live-choice-mark">{wrong ? '내 답' : '제출'}</span> : null}
          </>
          const className = ['qb-live-choice', correct && 'qb-live-choice-correct', selected && 'qb-live-choice-selected', wrong && 'qb-live-choice-wrong'].filter(Boolean).join(' ')
          return manage || !active
            ? <div className={className} key={choice.id}>{content}</div>
            : <button type="button" key={choice.id} className={className} aria-keyshortcuts={String(index + 1)} aria-pressed={selected} disabled={locked} onClick={() => onAnswer(choice.id)}>{content}</button>
        })}
      </div>
      {manage && <div className="qb-live-round-actions">
        {active ? <Button primary disabled={!!pending} onClick={() => onAction('reveal')}><Eye size={17} /> 정답 공개</Button> :
          <Button primary disabled={!!pending} onClick={() => onAction('advance')}>{room.questionNumber >= room.questionCount ? '최종 결과 보기' : '다음 문제'} <ArrowRight size={18} /></Button>}
      </div>}
      {!manage && active && <p className="qb-live-round-note" role="status">{ownAnswer ? '답안을 제출했어요. 정답 공개를 기다려 주세요.' : expired ? '시간이 끝났어요. 정답을 기다려 주세요.' : '보기 번호를 눌러 답을 고를 수 있어요.'}</p>}
      {!active && <Scoreboard room={room} user={user} />}
    </div>
  )
}

export default function CardLive({ material, route, api, manage, user, notify, onExit }) {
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
      if (controller.signal.aborted) return
      const observedVersion = version.current
      try {
        if (!mutation.current) {
          const data = await api(base, { signal: controller.signal })
          if (!controller.signal.aborted && !mutation.current && version.current === observedVersion) {
            setRoom(data.room)
            setClockOffset(readClock(data.room))
            setLoaded(true)
            setConnectionLost(false)
          }
        }
      } catch {
        if (!controller.signal.aborted && version.current === observedVersion) setConnectionLost(true)
      } finally {
        if (!controller.signal.aborted) timeout = window.setTimeout(poll, document.hidden ? 3500 : 1000)
      }
    }
    poll()
    return () => {
      controller.abort()
      window.clearTimeout(timeout)
    }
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
      setRoom(data.room)
      setClockOffset(readClock(data.room))
      setLoaded(true)
      setConnectionLost(false)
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
  return (
    <section className="qb-live" aria-label="실시간 암기카드 퀴즈" ref={stageRef} tabIndex={-1}>
      <header className="qb-live-top">
        <Button quiet onClick={onExit}><ArrowLeft size={17} /> 자료로 돌아가기</Button>
        <div className="qb-live-top-actions">
          {manage && ['lobby', 'question', 'reveal'].includes(phase) && <Button quiet disabled={!!pending} onClick={end}><Flag size={16} /> 퀴즈 종료</Button>}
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
          : phase === 'ended' ? <div className="qb-live-finish qb-live-enter">
            <div className="qb-live-hero"><div className="qb-live-orb"><Medal size={34} strokeWidth={1.7} /></div><h2>퀴즈가 끝났어요</h2>
              {room.me && <p>{room.me.correctAnswers}문제 정답 · {room.me.score}점</p>}
              {manage && <Button primary onClick={() => setSetup(true)}><RotateCcw size={17} /> 새 퀴즈 열기</Button>}
            </div>
            <Scoreboard room={room} user={user} final />
          </div> :
            <LiveQuestion key={room.id + ':' + room.questionNumber + ':' + phase} room={room} user={user} manage={host} pending={pending} clockOffset={clockOffset} onAction={perform} onAnswer={(choiceId) => perform('answer', { questionId: room.question.id, choiceId })} />}
    </section>
  )
}
