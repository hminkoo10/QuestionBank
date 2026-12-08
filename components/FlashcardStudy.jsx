'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, CornerUpLeft, Flame, Headphones, History, Keyboard, Layers3, ListChecks, RotateCcw, Settings2, Shuffle, SpellCheck, Star, Target, Timer, Trophy, Volume2, X } from 'lucide-react'
import './flashcard-study.css'
import { reducedMotion } from './motion.js'
import MotionSetting from './MotionSetting.jsx'
import { MaterialAiAssistant } from './AiAssistant.jsx'
import { answerKey, answerMatches, exampleParts, firstAnswer } from '../lib/card-answers.js'
import { cardAnswerKeys, chooseCardDistractors, rankSimilarCards } from '../lib/card-similarity.js'
import { SPEECH_LANGUAGES, browserVoices, canSpeak, rankVoices, saveVoiceName, savedVoiceName, speakText, voiceLabel } from './speech.js'

// Study modes. Three of them feed the per-family completion rates shown on the deck:
// memorize (flip cards), recall (pick from choices) and spell (type the answer).
const MODES = {
  flip: { label: '암기', Icon: Layers3, family: 'memorize', hint: '카드를 뒤집어 보고 아는 카드와 모르는 카드로 나눠요.' },
  multiple: { label: '리콜', Icon: CircleHelp, family: 'recall', hint: '문제를 보고 알맞은 답을 보기에서 골라요.' },
  write: { label: '스펠', Icon: Keyboard, family: 'spell', hint: '답을 직접 입력하며 철자까지 익혀요.' },
  spell: { label: '철자 배열', Icon: SpellCheck, family: 'spell', hint: '글자를 순서대로 골라 답을 완성해요.' },
  listen: { label: '듣고 쓰기', Icon: Headphones, family: 'spell', hint: '발음을 듣고 앞면을 입력해요.' },
  match: { label: '매칭 게임', Icon: Shuffle, hint: '짝이 맞는 카드를 빠르게 찾아 기록을 줄여요.' },
  review: { label: '복습', Icon: RotateCcw, hint: '다시 볼 때가 된 카드만 골라 복습해요.' },
  test: { label: '테스트', Icon: ListChecks, hint: '제한 시간 안에 풀고 점수를 기록해요.' },
}
const FAMILIES = [['memorize', 'flip'], ['recall', 'multiple'], ['spell', 'write']]
// The modes that go through their family's cards in 회차, picking up where the learner left off:
// the cards already done in the 회차 under way are left out when the mode starts again.
const PASS_FAMILIES = {flip: 'memorize', multiple: 'recall', write: 'spell', spell: 'spell', listen: 'spell'}
const QUIZ_MODES = new Set(['multiple', 'write', 'spell', 'listen'])
const STAGES = [['new', '미학습'], ['learning', '학습 중'], ['mastered', '암기 완료']]
const ratings = [
  ['again', '다시'],
  ['hard', '어려움'],
  ['good', '기억함'],
  ['easy', '쉬움'],
]
const MATCH_PAIRS = 6

// Keyboard shortcuts per mode, ClassCard style: sort with the arrows, flip with Space.
// Each entry is [keys, action]; a key written "Shift+←" renders as two keys.
const CARD_NAVIGATION_SHORTCUTS = [
  [['A', 'Shift+←', 'Backspace'], '이전 카드'],
  [['D', 'Shift+→'], '다음 카드 (평가 없이)'],
]
const SHORTCUTS = {
  flip: [
    [['Space', '↑', '↓'], '카드 뒤집기'],
    [['←', '1'], '모르겠어요 (왼쪽으로 넘기기)'],
    [['→', '2'], '알아요 (오른쪽으로 넘기기)'],
    ...CARD_NAVIGATION_SHORTCUTS,
  ],
  review: [
    [['Space', '↑', '↓'], '카드 뒤집기'],
    [['←'], '뒤집은 뒤: 다시'],
    [['→'], '뒤집은 뒤: 기억함'],
    [['1', '2', '3', '4'], '뒤집은 뒤: 다시 · 어려움 · 기억함 · 쉬움'],
    ...CARD_NAVIGATION_SHORTCUTS,
  ],
  multiple: [
    [['1', '2', '3', '4'], '보기 고르기'],
    [['→', 'Enter'], '답한 뒤 다음 카드'],
  ],
  write: [
    [['Enter'], '채점'],
    [['Enter', '→'], '채점한 뒤 다음 카드'],
  ],
  spell: [
    [['글자 키'], '같은 글자 타일 고르기'],
    [['Backspace'], '마지막 글자 지우기'],
    [['Enter'], '채점 · 다음 카드'],
  ],
  listen: [
    [['Enter'], '채점'],
    [['Enter', '→'], '채점한 뒤 다음 카드'],
  ],
  test: [
    [['Enter'], '답안 제출'],
  ],
  match: [
    [['Tab', 'Enter'], '타일 고르기'],
  ],
}
// Modes where letter keys type the answer (or pick letter tiles).
const TYPING_MODES = new Set(['write', 'spell', 'listen', 'test'])
// Audio and favorites use one combination in every mode, so it also works with the cursor
// in an answer box.
const SPEAK_KEY = 'Alt+A'
const STAR_KEY = 'Alt+S'
const COMMON_SHORTCUTS = [
  [['?'], '단축키 보기 (입력 칸이 비어 있을 때)'],
  [['Esc'], '학습 모드로 나가기'],
]
function shortcutRows(mode, star) {
  if (!SHORTCUTS[mode] || mode === 'match') return [...(SHORTCUTS[mode] ?? []), COMMON_SHORTCUTS[1]]
  const typing = TYPING_MODES.has(mode)
  return [
    ...SHORTCUTS[mode],
    [[SPEAK_KEY], mode === 'listen' ? '다시 듣기' : '발음 듣기'],
    ...(star ? [[[STAR_KEY], '즐겨찾기']] : []),
    typing && mode !== 'spell' ? COMMON_SHORTCUTS[0] : [['?'], '단축키 보기'],
    COMMON_SHORTCUTS[1],
  ]
}
const KEY_HINTS = {
  flip: [['Space', '뒤집기'], ['←', '모르겠어요'], ['→', '알아요'], [STAR_KEY, '즐겨찾기']],
  review: [['Space', '뒤집기'], ['←', '다시'], ['→', '기억함'], [STAR_KEY, '즐겨찾기']],
  multiple: [['1–4', '고르기'], ['→', '다음'], [SPEAK_KEY, '발음'], [STAR_KEY, '즐겨찾기']],
  write: [['Enter', '채점'], [SPEAK_KEY, '발음'], [STAR_KEY, '즐겨찾기']],
  spell: [['글자 키', '고르기'], ['Backspace', '지우기'], ['Enter', '채점'], [STAR_KEY, '즐겨찾기']],
  listen: [['Enter', '채점'], [SPEAK_KEY, '다시 듣기'], [STAR_KEY, '즐겨찾기']],
  test: [['Enter', '제출'], [STAR_KEY, '즐겨찾기']],
}

function Keys({ keys }) {
  return keys.map((key, place) => <span key={key} className="qb-fs-keycombo">
    {place > 0 && <span className="qb-fs-key-or">/</span>}
    {key.split('+').map((part, index) => <span key={part}>{index > 0 && '+'}<kbd>{part}</kbd></span>)}
  </span>)
}

function ShortcutDialog({ dialog, mode, star }) {
  const rows = shortcutRows(mode, star)
  return <dialog ref={dialog} className="qb-keyboard-dialog qb-fs-keys" aria-labelledby="qb-fs-keys-title" onClick={event => {
    // A click on the backdrop lands on the dialog element itself, outside its box.
    const box = event.currentTarget.getBoundingClientRect()
    const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom
    if (event.target === event.currentTarget && outside) event.currentTarget.close()
  }}>
    <header><h2 id="qb-fs-keys-title">{MODES[mode]?.label ?? '학습'} 단축키</h2><button className="qb-icon-button" type="button" aria-label="단축키 닫기" onClick={() => dialog.current.close()}><X size={19} /></button></header>
    <dl>
      {rows.map(([keys, label]) => <div key={label}><dt>{label}</dt><dd><Keys keys={keys} /></dd></div>)}
    </dl>
    <MotionSetting compact className="qb-keyboard-motion" />
  </dialog>
}

// The one-line reminder under the card; only shown where a keyboard is likely (see the CSS).
function KeyHint({ mode, star, onOpen }) {
  const hints = KEY_HINTS[mode]?.filter(([, label]) => star || label !== '즐겨찾기')
  if (!hints) return null
  return <p className="qb-fs-keyhint">
    {hints.map(([key, label]) => <span key={key}><Keys keys={[key]} /> {label}</span>)}
    <button type="button" className="qb-link" onClick={onOpen}><kbd>?</kbd> 모든 단축키</button>
  </p>
}
const AUTO_ADVANCE_MS = 1800
const LIST_PREVIEW = 30

const dateFormat = new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short'})
const scopeLabels = {all: '전체', favorites: '즐겨찾기', weak: '취약 카드', selected: '고른 카드'}
const preferenceKey = 'qbank-card-practice-v1'
const defaultPreferences = {present: 'front', shuffle: false, autoplay: false, retry: true, sectionSize: 20}
const sectionPresets = [10, 20, 30, 50]
const SECTION_MIN = 5
const SECTION_MAX = 200
const validSectionSize = (value) => Number.isInteger(value) && value >= SECTION_MIN && value <= SECTION_MAX

// Where a learner is in a deck, kept in this browser per account and deck (`storageKey`): the
// 구간 or 학습할 카드 last opened, a 테스트 left unfinished and a 매칭 game left unfinished. Coming
// back to the deck picks these up. Storage can be unavailable (a private window), so every access
// is guarded and the study works without it.
function readStored(key) {
  if (!key) return null
  try {
    return JSON.parse(window.localStorage.getItem(key) || 'null')
  } catch {
    return null
  }
}

function writeStored(key, value) {
  if (!key) return
  try {
    if (value == null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Nothing is kept for next time; the current study goes on.
  }
}

// A short fingerprint of a set of cards, so a saved game resumes only on the same cards.
function cardSetKey(cards) {
  let hash = 0
  for (const id of cards.map(card => card.id).sort()) {
    for (let at = 0; at < id.length; at += 1) hash = (Math.imul(hash, 31) + id.charCodeAt(at)) | 0
  }
  return cards.length + ':' + (hash >>> 0).toString(36)
}

// A paused 테스트 that still fits the deck: every card it asks is still in it.
function resumableTest(saved, cards) {
  if (!saved || saved.v !== 1 || !Array.isArray(saved.queue) || !saved.queue.length || !Array.isArray(saved.results)) return null
  const ids = new Set(cards.map(card => card.id))
  if (!saved.queue.every(id => ids.has(id)) || !saved.results.every(result => ids.has(result.cardId))) return null
  if (!Number.isInteger(saved.index) || saved.index < 0 || saved.index >= saved.queue.length) return null
  if (!(saved.limitSeconds > 0) || !(saved.elapsedMs >= 0) || saved.elapsedMs >= saved.limitSeconds * 1000) return null
  return saved
}
// 학습 방법: what a card shows as the question. 예문 제시 blanks the card's word out of its example
// sentence; a card without an example shows its meaning instead.
const PRESENTATIONS = [
  ['front', '단어 제시', '앞면(단어)을 보고 뒷면(뜻)을 맞혀요.'],
  ['back', '의미 제시', '뒷면(뜻)을 보고 앞면(단어)을 맞혀요.'],
  ['example', '예문 제시', '단어 자리가 빈칸인 예문을 보고 단어를 맞혀요.'],
]
const PRESENT_MODES = new Set(['flip', 'review', 'multiple', 'write', 'spell'])


async function leaveMotion(element, direction) {
  if (!element?.animate) return
  const reduce = reducedMotion()
  const transform = reduce ? 'none' : direction
    ? `translateX(${direction === 'back' ? 42 : -42}px) scale(.97)`
    : 'translateY(10px) scale(.985)'
  const animation = element.animate([
    {opacity: 1, transform: 'none'},
    {opacity: 0, transform},
  ], {duration: reduce ? 120 : direction ? 160 : 145, easing: 'cubic-bezier(.4,0,.72,.4)', fill: 'forwards'})
  await animation.finished.catch(() => {})
  window.requestAnimationFrame(() => animation.cancel())
}

// Card to card (이전·다음), the old card fades out in 90ms, drifting the way
// the cards move, while the new one slides in after it (.qb-fs-card-slot): the two words never
// sit on top of each other. `from` is how the card looks now, if it was still coming in.
function slideAway(element, direction, from) {
  const start = from.transform === 'none' ? '' : from.transform + ' '
  const shift = reducedMotion() ? 0 : direction === 'back' ? 14 : -14
  return element.animate([
    {opacity: from.opacity, transform: `${start}translateX(0)`},
    {opacity: 0, transform: `${start}translateX(${shift}px)`},
  ], {duration: 90, easing: 'linear', fill: 'forwards'}).finished.catch(() => {})
}

// Throws a card off the side it was sorted to (right: know, left: not yet), continuing from where
// a finger let go. Buttons and keys use it too, so every answer leaves the same way.
async function flyOut(element, direction, fromX = 0, from = {opacity: 1, transform: 'none'}) {
  if (!element?.animate) return
  const sign = direction === 'know' ? 1 : -1
  element.style.setProperty('--qb-swipe', String(sign))
  const reduce = reducedMotion()
  const distance = Math.max(window.innerWidth * .7, 480)
  const start = from.transform === 'none' ? '' : from.transform + ' '
  const animation = reduce
    ? element.animate([{opacity: from.opacity}, {opacity: 0}], {duration: 170, easing: 'ease-in', fill: 'forwards'})
    : element.animate([
      {opacity: from.opacity, transform: `${start}translateX(${fromX}px) rotate(${fromX / 22}deg)`},
      {opacity: 1, transform: `translateX(${fromX + sign * 46}px) rotate(${(fromX + sign * 46) / 22}deg)`, offset: .22},
      // It stays solid over the card coming up underneath, and fades only once it is mostly off it.
      {opacity: 1, offset: .6},
      {opacity: 0, transform: `translateX(${sign * distance}px) rotate(${sign * 18}deg)`},
    ], {duration: fromX ? 300 : 380, easing: 'cubic-bezier(.35,.1,.75,.45)', fill: 'forwards'})
  await animation.finished.catch(() => {})
  window.requestAnimationFrame(() => animation.cancel())
}

// A stand-in for the card on screen, laid over it where it stands. The stand-in plays the card's
// way out while the next card takes its place underneath, so the buttons below never blink and
// no empty frame shows between two cards. Returns the stand-in and how it looks right now (the
// card may still be coming in), or null when there is nothing to copy.
function cardStandIn(element) {
  const stage = element?.closest('.qb-fs-card-stage')
  if (!stage || !element.animate || getComputedStyle(stage).position === 'static') return null
  // Where the card's box sits in the stage, leaving out any motion it is in.
  let left = 0
  let top = 0
  let box = element
  while (box && box !== stage) {
    left += box.offsetLeft
    top += box.offsetTop
    box = box.offsetParent
  }
  if (box !== stage) return null
  const slot = getComputedStyle(element.parentElement)
  const copy = element.cloneNode(true)
  copy.removeAttribute('data-dragging')
  copy.setAttribute('aria-hidden', 'true')
  copy.inert = true
  copy.classList.add('qb-fs-stand-in')
  Object.assign(copy.style, {left: left + 'px', top: top + 'px', width: element.offsetWidth + 'px', height: element.offsetHeight + 'px'})
  stage.append(copy)
  return {copy, from: {opacity: Number(slot.opacity), transform: slot.transform}}
}

function timeText(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
}

export function recordText(ms) {
  return (Math.max(0, ms) / 1000).toFixed(1) + '초'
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
  return String(text ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function graphemes(text) {
  return typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment)
    : Array.from(text)
}

function chunk(values, size) {
  const groups = []
  for (let start = 0; start < values.length; start += size) groups.push(values.slice(start, start + size))
  return groups
}

const otherSide = (side) => side === 'back' ? 'front' : 'back'
const faceOf = (card, side) => side === 'back' ? {text: card.back, image: card.backImage} : {text: card.front, image: card.frontImage}
const hasExample = (card) => Boolean(card.example?.trim())

// The face a card asks with under the chosen 학습 방법, and the face that answers it.
function promptFace(card, present) {
  if (present === 'example' && hasExample(card)) return {label: '예문', example: exampleParts(card.example, card.front)}
  const side = present === 'front' ? 'front' : 'back'
  return {label: side === 'back' ? '뒷면' : '앞면', ...faceOf(card, side)}
}
function answerFace(card, present) {
  if (present === 'front') return {label: '뒷면', ...faceOf(card, 'back')}
  if (present === 'example' && hasExample(card)) return {label: '정답', ...faceOf(card, 'front'), note: card.back}
  return {label: '앞면', ...faceOf(card, 'front')}
}
const faceSpeech = (face) => face.example ? face.example.map(part => part.hit ? '빈칸' : part.text).join('') : face.text

// A face's text; an example sentence shows the card's word as a blank, or marked once answered.
function FaceText({ face, as: Tag = 'strong', reveal = false }) {
  if (!face.example) return <Tag>{face.text}</Tag>
  return <Tag className="qb-fs-example">{face.example.map((part, place) => !part.hit ? <span key={place}>{part.text}</span>
    : reveal ? <mark key={place}>{part.text}</mark>
      : <span key={place} className="qb-fs-blank" role="img" aria-label="빈칸">{'\u00a0'.repeat(Math.max(4, Math.min(12, part.text.length)))}</span>)}</Tag>
}
const answerOf = (card, side) => side === 'back' ? card.front : card.back
// Keep every valid answer to an indistinguishable prompt away from its distractors,
// including the alternate words that produce the same blanked example.
function makeRecallPlan(cards, presentation) {
  const answerSide = presentation === 'front' ? 'back' : 'front'
  const groups = new Map()
  const byCard = new Map()
  for (const card of cards) {
    const face = promptFace(card, presentation)
    const text = face.example ? face.example.map(part => part.hit ? '\u0000' : part.text).join('') : face.text
    const promptKey = face.label + ':' + (answerKey(text) || normalize(text))
    let group = groups.get(promptKey)
    if (!group) {
      group = { answers: new Set(), keys: new Set(), playable: false }
      groups.set(promptKey, group)
    }
    const answer = card[answerSide]
    const keys = cardAnswerKeys(answer)
    group.answers.add(answer)
    for (const key of keys) group.keys.add(key)
    byCard.set(card.id, { card, group, keys })
  }
  const entries = [...byCard.values()]
  for (const group of groups.values()) {
    group.playable = entries.some(entry => entry.group !== group
      && entry.keys.length > 0 && !entry.keys.some(key => group.keys.has(key)))
  }
  return { answerSide, byCard, entries }
}

function canRecall(plan, card) {
  const entry = plan.byCard.get(card.id)
  return Boolean(entry?.keys.length && entry.group.playable)
}

// Each choice keeps the other face of the card it came from (`pair`), shown beside a choice
// once the card is missed, so the student also learns what the wrong choices mean.
function recallOptions(card, plan) {
  const { group } = plan.byCard.get(card.id)
  const pool = plan.entries.filter(entry => entry.group !== group).map(entry => entry.card)
  const distractors = chooseCardDistractors(card, shuffled(pool), { answerSide: plan.answerSide, validAnswers: [...group.answers] })
  const pairSide = otherSide(plan.answerSide)
  return shuffled([card, ...distractors].map(option => ({ text: option[plan.answerSide], pair: option[pairSide]?.trim() || '' })))
}

// The other face of a deck card (other than `card`) that a wrong answer belongs to, as in a
// meaning typed for the wrong word: "banana" → "바나나".
function answerPair(cards, value, answerSide, card) {
  if (!String(value ?? '').trim()) return ''
  const owner = cards.find(other => other.id !== card?.id && other[answerSide] && answerMatches(value, other[answerSide]))
  return owner?.[otherSide(answerSide)]?.trim() || ''
}

const stageOf = (item) => !item ? 'new' : item.streak >= 3 ? 'mastered' : 'learning'

// Reads a card aloud with the most natural voice the browser has (or the one chosen in 학습 설정).
export function speakCard(card, notify) {
  if (!speakText(card.pronunciation || card.front)) notify('이 브라우저에서는 발음 듣기를 지원하지 않습니다.')
}

function speakFace(card, side, notify) {
  speakCard(side === 'back' ? {front: card.back} : card, notify)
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
  return src ? <img className="qb-card-image" src={src} alt={alt} referrerPolicy="no-referrer" draggable="false" /> : null
}

// Settings that apply to every mode. 학습 방법 and 구간 sit on the deck page itself, one tap away.
function PracticeSettings({value, onChange}) {
  const summary = [value.shuffle ? '섞기' : '순서대로', value.retry ? '틀린 카드 다시' : null, value.autoplay ? '자동 발음' : null].filter(Boolean).join(' · ')
  return <details className="qb-fs-settings">
    <summary><Settings2 size={17} /> 학습 설정 <span className="qb-fs-settings-summary">{summary}</span></summary>
    <div className="qb-fs-settings-grid">
      <div className="qb-fs-setting">
        <span className="qb-fs-setting-label" id="qb-fs-order-label">카드 순서</span>
        <div className="qb-fs-segment" role="group" aria-labelledby="qb-fs-order-label">
          <button type="button" aria-pressed={!value.shuffle} onClick={() => onChange({shuffle: false})}>순서대로</button>
          <button type="button" aria-pressed={value.shuffle} onClick={() => onChange({shuffle: true})}><Shuffle size={14} /> 섞기</button>
        </div>
        <small>테스트는 항상 섞어서 냅니다.</small>
      </div>
      <div className="qb-fs-preference-toggles">
        <label><input type="checkbox" checked={value.retry} onChange={(event) => onChange({retry: event.target.checked})} /> 틀린 카드는 끝에서 다시 풀기</label>
        <label><input type="checkbox" checked={value.autoplay} onChange={(event) => onChange({autoplay: event.target.checked})} /> 암기·복습에서 보이는 면 발음 자동 재생</label>
      </div>
      <VoicePicker />
      <p className="qb-fs-setting-note"><Check size={15} /> 직접 입력하는 답은 띄어쓰기·대소문자·문장부호를 따지지 않고, 쉼표로 나눈 뜻은 하나만 맞혀도 정답이에요.</p>
      <MotionSetting compact className="qb-fs-motion" />
    </div>
  </details>
}

// 발음 목소리: per language, 자동 picks the most natural voice this browser has; the list shows
// the natural ones first. Browsers load voices late, so the list follows `voiceschanged`.
function VoicePicker() {
  const [voices, setVoices] = useState([])
  const [chosen, setChosen] = useState({})
  useEffect(() => {
    if (!canSpeak()) return undefined
    const load = () => setVoices(browserVoices())
    load()
    setChosen(Object.fromEntries(SPEECH_LANGUAGES.map(([key, , lang]) => [key, savedVoiceName(lang)])))
    window.speechSynthesis.addEventListener('voiceschanged', load)
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load)
  }, [])
  const languages = SPEECH_LANGUAGES.map(([key, label, lang, sample]) => ({key, label, lang, sample, voices: rankVoices(voices, lang)})).filter(item => item.voices.length)
  if (!languages.length) return null
  function choose(item, name) {
    saveVoiceName(item.lang, name)
    setChosen(current => ({...current, [item.key]: name}))
    speakText(item.sample, {lang: item.lang, voiceName: name})
  }
  return <div className="qb-fs-setting qb-fs-voices">
    <span className="qb-fs-setting-label">발음 목소리</span>
    {languages.map(item => {
      const name = item.voices.some(voice => voice.name === chosen[item.key]) ? chosen[item.key] : ''
      return <div className="qb-fs-voice" key={item.key}>
        <label className="qb-fs-voice-label" htmlFor={`qb-fs-voice-${item.key}`}>{item.label}</label>
        <select id={`qb-fs-voice-${item.key}`} value={name} onChange={(event) => choose(item, event.target.value)}>
          <option value="">자동 · {voiceLabel(item.voices[0])}</option>
          {item.voices.map(voice => <option key={voice.voiceURI || voice.name} value={voice.name}>{voiceLabel(voice)}{voice.lang ? ` (${voice.lang})` : ''}</option>)}
        </select>
        <button type="button" className="qb-icon-button" aria-label={`${item.label} 목소리 들어보기`} title="들어보기" onClick={() => speakText(item.sample, {lang: item.lang, voiceName: name})}><Volume2 size={15} /></button>
      </div>
    })}
    <small>자동은 이 기기에서 가장 자연스러운 목소리를 골라요. 기기·브라우저마다 목소리가 달라요.</small>
  </div>
}

// 학습 방법, as one row of buttons on the deck page.
function PresentPicker({value, exampleCount, total, onChange}) {
  const hint = PRESENTATIONS.find(([key]) => key === value)?.[2]
  return <div className="qb-fs-present-picker">
    <div className="qb-fs-segment" role="group" aria-label="학습 방법">
      {PRESENTATIONS.map(([key, label]) => <button type="button" key={key} aria-pressed={value === key}
        disabled={key === 'example' && !exampleCount} title={key === 'example' && !exampleCount ? '예문이 있는 카드가 없습니다. 카드 편집에서 예문을 넣을 수 있어요.' : undefined}
        onClick={() => onChange(key)}>{label}</button>)}
    </div>
    <small>{hint}{value === 'example' && exampleCount < total ? ` 예문이 없는 카드 ${total - exampleCount}장은 뜻을 보여 줘요.` : ''}</small>
  </div>
}

// 구간: how many cards a section holds, one menu; 직접 입력 turns it into a number field.
function SectionSizePicker({value, total, onChange}) {
  const [draft, setDraft] = useState(null)
  const options = [...new Set([...sectionPresets.filter(size => size < total), value])].sort((a, b) => a - b)
  function commit() {
    if (draft == null) return
    const size = Math.round(Number(draft))
    setDraft(null)
    if (draft !== '' && Number.isFinite(size)) onChange(Math.min(SECTION_MAX, Math.max(SECTION_MIN, size)))
  }
  if (draft != null) return <label className="qb-fs-size-field">
    <input type="number" inputMode="numeric" min={SECTION_MIN} max={SECTION_MAX} aria-label="구간 크기 직접 입력" autoFocus
      value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); commit() }
        if (event.key === 'Escape') { event.preventDefault(); setDraft(null) }
      }} />
    <span>개씩</span>
  </label>
  return <select className="qb-fs-size-select" aria-label="구간 크기" value={value}
    onChange={(event) => event.target.value === 'custom' ? setDraft(String(value)) : onChange(Number(event.target.value))}>
    {options.map(size => <option key={size} value={size}>{size}개씩</option>)}
    <option value="custom">직접 입력…</option>
  </select>
}

const FAMILY_NAMES = {memorize: '암기', recall: '리콜', spell: '스펠'}

// 구간 목록: one row per section with its 암기·리콜·스펠 progress. Opening a row studies that
// section (the mode bar below says so) and shows its cards; closing it goes back to every card.
function SectionList({groups, size, total, active, onSelect, onSize, familyByCard, progressByCard, favorites, canStar, starSaving, onStar, notify, preview, loading}) {
  const bodyId = useId()
  return <section className="qb-fs-panel qb-fs-units" aria-labelledby="qb-fs-units-title">
    <div className="qb-fs-units-head">
      <h3 id="qb-fs-units-title">구간</h3>
      <span className="qb-fs-units-count">{total}장 · {groups.length}구간</span>
      <SectionSizePicker value={size} total={total} onChange={onSize} />
    </div>
    <ol className="qb-fs-unit-list">
      {groups.map((group, place) => {
        const open = active === place
        const first = place * size + 1
        const last = place * size + group.length
        const shares = FAMILIES.map(([family]) => [family, group.filter(card => familyByCard.get(card.id)?.[family]).length / group.length])
        const done = !preview && !loading && shares.every(([, share]) => share >= 1)
        const progressText = shares.map(([family, share]) => `${FAMILY_NAMES[family]} ${Math.round(100 * share)}%`).join(', ')
        return <li key={place} className="qb-fs-unit" data-open={open || undefined} data-done={done || undefined}>
          <button type="button" className="qb-fs-unit-head" aria-expanded={open} aria-controls={open ? bodyId : undefined}
            aria-label={`${place + 1}구간, ${first}–${last}번${preview || loading ? '' : ', ' + progressText}`} onClick={() => onSelect(open ? null : place)}>
            <span className="qb-fs-unit-number" aria-hidden="true">{done ? <Check size={15} strokeWidth={2.6} /> : place + 1}</span>
            <span className="qb-fs-unit-title"><strong>{place + 1}구간</strong><small>{first}–{last}번</small></span>
            {!preview && <span className="qb-fs-unit-progress" aria-hidden="true">
              {shares.map(([family, share]) => <span key={family} className="qb-fs-unit-pill" data-family={family} data-done={(!loading && share >= 1) || undefined}>
                <i>{FAMILY_NAMES[family]}</i>
                <b>{loading ? '–' : share >= 1 ? <Check size={12} strokeWidth={2.8} /> : `${Math.round(100 * share)}%`}</b>
              </span>)}
            </span>}
            <ChevronDown className="qb-fs-unit-chevron" size={18} aria-hidden="true" />
          </button>
          {open && <div className="qb-fs-unit-body" id={bodyId}>
            <ul className="qb-fs-words">
              {group.map(card => {
                const stage = stageOf(progressByCard.get(card.id))
                const starred = favorites.includes(card.id)
                return <li key={card.id} className="qb-fs-word">
                  {!preview && <span className="qb-fs-stage-dot" data-stage={stage} title={STAGES.find(([key]) => key === stage)[1]} />}
                  <span className="qb-fs-word-text"><strong>{card.front}</strong><span>{card.back}</span></span>
                  <span className="qb-fs-word-actions">
                    <button type="button" className="qb-icon-button" aria-label={card.front + ' 발음 듣기'} onClick={() => speakCard(card, notify)}><Volume2 size={15} /></button>
                    {canStar && <button type="button" className={'qb-icon-button qb-fs-star' + (starred ? ' qb-fs-starred' : '')} aria-label={card.front + ' 즐겨찾기'} aria-pressed={starred} disabled={starSaving} onClick={() => onStar(card)}><Star size={15} /></button>}
                  </span>
                </li>
              })}
            </ul>
          </div>}
        </li>
      })}
    </ol>
    <p className="qb-fs-units-hint">{groups.length > 1 ? '구간을 펼치면 그 구간만 학습해요. 접으면 전체 카드를 학습해요.' : `카드 ${total}장이 한 구간에 다 들어가요. 구간 크기를 줄이면 나눠서 학습할 수 있어요.`}</p>
  </section>
}

const BAR_LABELS = {match: '매칭', listen: '듣기', spell: '철자'}

// 학습 바: every mode in one row, kept in view at the bottom while the section list scrolls.
// It always says which cards a mode will use.
function ModeBar({label, count, percentOf, roundOf, meta, disabled, reason, onLaunch, onClear, onReset}) {
  const groups = [['flip', 'multiple', 'write', 'spell', 'listen'], ['match', 'review', 'test']]
  return <section className="qb-fs-modebar" aria-label="학습 모드">
    <div className="qb-fs-modebar-scope" aria-live="polite">
      <span>학습할 카드</span>
      <strong>{label}</strong>
      <small>{count}장</small>
      {onClear && <button type="button" className="qb-fs-modebar-clear" onClick={onClear} aria-label="전체 카드로 학습"><X size={13} /></button>}
      {onReset && <button type="button" className="qb-fs-modebar-reset" onClick={onReset} aria-haspopup="dialog" aria-label="암기 초기화"
        title="학습할 카드의 암기 진도를 지우고 1회차부터 다시 해요."><RotateCcw size={12} /> <span className="qb-fs-modebar-reset-scope">암기 </span>초기화</button>}
    </div>
    <div className="qb-fs-modebar-modes">
      {groups.map((keys, group) => <div key={group} className="qb-fs-modebar-group">
        {keys.map(key => {
          const {label: name, Icon, family, hint} = MODES[key]
          const percent = FAMILIES.some(([, main]) => main === key) ? percentOf(family) : null
          // 암기·리콜·스펠 count the 회차 under way; from 2회차 on the note names it.
          const round = percent != null ? roundOf(family) : 1
          const pass = round > 1 ? `${round}회차 ` : ''
          const note = percent != null ? (percent >= 100 ? '완료' : `${pass}${percent}%`) : meta(key)
          return <button type="button" key={key} className="qb-fs-mode" data-mode={key} data-family={family} data-done={percent >= 100 || undefined}
            title={reason(key) || (percent != null ? `${hint} ${key === 'flip' ? '외운' : '맞힌'} 카드는 건너뛰고 이어서 해요.` : hint)} disabled={disabled(key)} onClick={() => onLaunch(key)}
            style={percent != null ? {'--qb-fill': percent / 100} : undefined}>
            <span className="qb-fs-mode-glyph"><Icon size={19} /></span>
            <strong>{BAR_LABELS[key] ?? name}</strong>
            <small>{note || ' '}</small>
            {percent != null && <i className="qb-fs-mode-bar" aria-hidden="true" />}
          </button>
        })}
      </div>)}
    </div>
  </section>
}

function Overview({ cards, label, progressByCard, dueCount, goal, deckMastered, preview, loading }) {
  const counts = {new: 0, learning: 0, mastered: 0}
  for (const card of cards) counts[stageOf(progressByCard.get(card.id))] += 1
  const total = cards.length || 1
  return <section className="qb-fs-panel qb-fs-overview" aria-label="학습 진도">
    <div className="qb-fs-overview-head">
      <div>
        <span className="qb-fs-eyebrow">{label}</span>
        <strong>{preview ? `카드 ${cards.length}개` : loading ? '진도를 불러오는 중…' : `${Math.round(100 * counts.mastered / total)}% 암기 완료`}</strong>
      </div>
      {!preview && !loading && dueCount > 0 && <span className="qb-fs-due"><RotateCcw size={14} /> 복습 예정 {dueCount}개</span>}
    </div>
    {preview ? <p className="qb-fs-note">교사 미리보기에서는 학습 기록이 저장되지 않습니다.</p> : <>
      <div className="qb-fs-stagebar" role="img" aria-label={STAGES.map(([key, name]) => `${name} ${counts[key]}개`).join(', ')}>
        {STAGES.map(([key]) => counts[key] > 0 && <span key={key} data-stage={key} style={{'--qb-share': counts[key] / total}} />)}
      </div>
      <ul className="qb-fs-legend">
        {STAGES.map(([key, name]) => <li key={key}><span className="qb-fs-stage-dot" data-stage={key} />{name}<strong>{loading ? '–' : counts[key]}</strong></li>)}
      </ul>
    </>}
    {goal && <div className="qb-fs-goal">
      <Target size={17} />
      <span>{goal.dueAt ? dateFormat.format(new Date(goal.dueAt)) + '까지 ' : ''}{goal.minMastered}개 암기</span>
      {!preview && <strong className={deckMastered >= goal.minMastered ? 'qb-fs-goal-met' : ''}>{deckMastered >= goal.minMastered ? '목표 달성' : `${deckMastered} / ${goal.minMastered}`}</strong>}
    </div>}
  </section>
}

function Records({ history, loading, error, retry }) {
  const [expanded, setExpanded] = useState(false)
  const tests = expanded ? history.sessions : history.sessions.slice(0, 4)
  const best = [...history.matches.best].sort((a, b) => b.total - a.total)
  return <section className="qb-fs-panel qb-fs-records" aria-labelledby="qb-fs-records-title">
    <div className="qb-fs-panel-title"><h3 id="qb-fs-records-title"><History size={17} /> 내 기록</h3></div>
    {loading ? <p role="status">기록을 불러오는 중입니다.</p> : error ? <p role="alert">기록을 불러오지 못했습니다. <button type="button" className="qb-action" onClick={retry}>다시 확인</button></p> : <>
      <div className="qb-fs-record-group">
        <h4>매칭 게임</h4>
        {best.length ? <ul>{best.map(record => <li key={record.id}>
          <span><Trophy size={14} /> {record.total}쌍 최고 기록</span><strong>{recordText(record.durationMs ?? record.durationSeconds * 1000)}</strong>
        </li>)}</ul> : <p>게임을 마치면 최고 기록이 남아요.</p>}
      </div>
      <div className="qb-fs-record-group">
        <h4>테스트 <span>{history.sessions.length}회</span></h4>
        {tests.length ? <ul>{tests.map(session => <li key={session.id}>
          <span><strong>{Math.round(100 * session.correct / session.total)}점</strong> · {session.correct}/{session.total}{session.durationSeconds != null ? ' · ' + timeText(session.durationSeconds) : ''}</span>
          <time dateTime={session.completedAt}>{dateFormat.format(new Date(session.completedAt))}</time>
        </li>)}</ul> : <p>테스트를 완료하면 점수를 확인할 수 있어요.</p>}
        {history.sessions.length > 4 && <button type="button" className="qb-link" onClick={() => setExpanded(!expanded)}>{expanded ? '접기' : '모든 기록 보기'}</button>}
      </div>
    </>}
  </section>
}

function CardList({ cards, title, progressByCard, favorites, canStar, starSaving, onStar, notify, preview }) {
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? cards : cards.slice(0, LIST_PREVIEW)
  return <section className="qb-fs-panel qb-fs-cardlist" aria-labelledby="qb-fs-cardlist-title">
    <div className="qb-fs-panel-title"><h3 id="qb-fs-cardlist-title">{title}</h3><span>{cards.length}개</span></div>
    <ol>
      {shown.map((card) => {
        const stage = stageOf(progressByCard.get(card.id))
        const starred = favorites.includes(card.id)
        return <li key={card.id}>
          {!preview && <span className="qb-fs-stage-dot" data-stage={stage} title={STAGES.find(([key]) => key === stage)[1]} />}
          <span className="qb-fs-cardlist-text">
            <strong>{card.front}</strong><span>{card.back}</span>
          </span>
          <span className="qb-fs-cardlist-actions">
            <button type="button" className="qb-icon-button" aria-label={card.front + ' 발음 듣기'} onClick={() => speakCard(card, notify)}><Volume2 size={15} /></button>
            {canStar && <button type="button" className={'qb-icon-button qb-fs-star' + (starred ? ' qb-fs-starred' : '')} aria-label={card.front + ' 즐겨찾기'} aria-pressed={starred} disabled={starSaving} onClick={() => onStar(card)}><Star size={15} /></button>}
          </span>
        </li>
      })}
    </ol>
    {cards.length > LIST_PREVIEW && <button type="button" className="qb-action qb-fs-more-cards" onClick={() => setExpanded(!expanded)}>{expanded ? '접기' : `${cards.length - LIST_PREVIEW}개 더 보기`}</button>}
  </section>
}

function Celebration() {
  const pieces = useMemo(() => Array.from({length: 22}, (_, index) => {
    const angle = (index / 22) * Math.PI * 2 + Math.random() * .4
    const distance = 70 + Math.random() * 90
    return {
      x: Math.round(Math.cos(angle) * distance), y: Math.round(Math.sin(angle) * distance - 30),
      r: Math.round(Math.random() * 540 - 270), d: Math.round(Math.random() * 120), c: index % 4,
    }
  }), [])
  return <span className="qb-fs-confetti" aria-hidden="true">{pieces.map((piece, index) => <i key={index} data-color={piece.c}
    style={{'--x': piece.x + 'px', '--y': piece.y + 'px', '--r': piece.r + 'deg', '--d': piece.d + 'ms'}} />)}</span>
}

// The memorize card: a real two-faced card that turns over, and that can be pushed
// right ("알아요") or left ("모르겠어요") with a mouse or finger.
function SwipeCard({ card, present, flipped, onFlip, onSwipe, disabled, cardRef, wrapRef, swipeLabels }) {
  const drag = useRef(null)
  const suppressClick = useRef(false)
  const front = promptFace(card, present)
  const back = answerFace(card, present)

  function threshold() {
    return Math.min(120, (wrapRef.current?.offsetWidth ?? 400) * .24)
  }
  function setOffset(dx) {
    const element = wrapRef.current
    if (!element) return
    element.style.setProperty('--qb-drag', dx + 'px')
    element.style.setProperty('--qb-swipe', String(Math.max(-1, Math.min(1, dx / threshold()))))
  }
  function release() {
    const element = wrapRef.current
    if (!element) return
    delete element.dataset.dragging
    setOffset(0)
  }
  function down(event) {
    suppressClick.current = false
    if (disabled || !onSwipe || (event.pointerType === 'mouse' && event.button !== 0)) return
    drag.current = {x: event.clientX, y: event.clientY, id: event.pointerId, dx: 0, active: false}
  }
  function move(event) {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y
    if (!state.active) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { drag.current = null; return }
      if (Math.abs(dx) < 9) return
      state.active = true
      event.currentTarget.setPointerCapture?.(event.pointerId)
      wrapRef.current.dataset.dragging = 'true'
    }
    state.dx = dx
    setOffset(dx)
  }
  async function up(event) {
    const state = drag.current
    drag.current = null
    if (!state?.active || state.id !== event.pointerId) return
    suppressClick.current = true
    if (Math.abs(state.dx) < threshold()) { release(); return }
    delete wrapRef.current.dataset.dragging
    const done = await onSwipe(state.dx > 0 ? 'know' : 'unknown', state.dx)
    if (!done) release()
  }
  function cancel() {
    if (drag.current?.active) release()
    drag.current = null
  }

  return <div className="qb-fs-swipe" ref={wrapRef}>
    <button type="button" ref={cardRef} className="qb-fs-flip" aria-pressed={flipped} aria-disabled={disabled}
      aria-label={faceSpeech(flipped ? back : front) + (flipped ? ', 뒤집힌 면' : '') + '. 눌러서 뒤집기'}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
      onClick={() => {
        if (suppressClick.current) { suppressClick.current = false; return }
        if (!disabled) onFlip()
      }}>
      <span className="qb-fs-flip-inner" data-flipped={flipped}>
        {[front, back].map((face, position) => <span key={position} className="qb-fs-face" data-face={position ? 'back' : 'front'} aria-hidden="true">
          <span className="qb-fs-face-label">{face.label}</span>
          <CardImage value={face.image} alt="" />
          <FaceText face={face} />
          {face.note && <span className="qb-fs-face-note">{face.note}</span>}
          <small>{onSwipe ? '눌러서 뒤집기 · 옆으로 밀어서 분류' : '눌러서 뒤집기'}</small>
        </span>)}
      </span>
    </button>
    {onSwipe && <>
      <span className="qb-fs-stamp qb-fs-stamp-know" aria-hidden="true"><Check size={18} /> {swipeLabels[1]}</span>
      <span className="qb-fs-stamp qb-fs-stamp-unknown" aria-hidden="true"><X size={18} /> {swipeLabels[0]}</span>
    </>}
  </div>
}

function matchEntries(pool) {
  return pool.map(card => ({
    card,
    keys: [...new Set([...cardAnswerKeys(card.front), ...cardAnswerKeys(card.back)])],
  }))
}

function distinctMatchPairs(entries) {
  const seen = new Set()
  const chosen = []
  for (const entry of entries) {
    if (!entry.keys.length || entry.keys.some(key => seen.has(key))) continue
    for (const key of entry.keys) seen.add(key)
    chosen.push(entry)
    if (chosen.length === MATCH_PAIRS) break
  }
  return chosen
}

function playableMatchPairs(entries) {
  const plain = distinctMatchPairs(entries)
  if (plain.length !== 1 || entries.length < 3) return plain
  // A card may block two otherwise compatible pairs. Try a compatible pair as the seed.
  for (const [index, first] of entries.entries()) {
    const second = entries.slice(index + 1).find(entry =>
      entry.keys.length > 0 && !entry.keys.some(key => first.keys.includes(key))
    )
    if (first.keys.length && second) return distinctMatchPairs([first, second, ...entries])
  }
  return plain
}

function dealBoard(pool) {
  const entries = matchEntries(pool)
  const shuffledEntries = shuffled(entries)
  const [anchor, ...rest] = shuffledEntries
  const byCard = new Map(rest.map(entry => [entry.card, entry]))
  const neighbors = anchor ? rankSimilarCards(anchor.card, rest.map(entry => entry.card)) : []
  const close = anchor ? distinctMatchPairs([anchor, ...neighbors.map(card => byCard.get(card))]) : []
  const fallback = playableMatchPairs(entries)
  const chosen = (close.length >= fallback.length ? close : fallback).map(entry => entry.card)
  const tiles = shuffled(chosen.flatMap(card => [matchTile(card, 'front'), matchTile(card, 'back')]))
  return {id: crypto.randomUUID(), cards: chosen, tiles}
}

function matchTile(card, side) {
  return {key: card.id + ':' + side, cardId: card.id, side, text: card[side], image: card[side + 'Image']}
}

// The board of a game left unfinished, laid out as it was, if all its cards are still in the pool.
function restoreBoard(saved, pool) {
  if (!saved || !Array.isArray(saved.cards) || !Array.isArray(saved.tiles)) return null
  const byId = new Map(pool.map(card => [card.id, card]))
  const chosen = saved.cards.map(id => byId.get(id))
  const tiles = saved.tiles.map(([cardId, side]) => byId.has(cardId) && (side === 'front' || side === 'back') ? matchTile(byId.get(cardId), side) : null)
  if (chosen.length < 2 || chosen.some(card => !card) || tiles.some(tile => !tile) || tiles.length !== chosen.length * 2
    || new Set(tiles.map(tile => tile.key)).size !== tiles.length || tiles.some(tile => !saved.cards.includes(tile.cardId))) return null
  return {id: crypto.randomUUID(), cards: chosen, tiles}
}

export function matchPairCount(pool) {
  return playableMatchPairs(matchEntries(pool)).length
}

// Timed pairs game: every word and meaning is a tile, the clock starts on the first
// pick and each wrong pair adds a second. Records are kept per board size.
// A game left unfinished (`saved`) comes back as it was; its clock stood still while the learner
// was away and runs again from the next pick. `onSave` keeps the game in progress, or null once
// it is over or dealt anew.
function MatchGame({ pool, saved, records, personal, onRecord, onSave, onDone }) {
  const [resume] = useState(() => {
    const restored = restoreBoard(saved, pool)
    return restored ? {board: restored, matched: saved.matched.filter(id => restored.cards.some(card => card.id === id)), penalty: Math.max(0, Number(saved.penalty) || 0), elapsed: Math.max(0, Number(saved.elapsedMs) || 0)} : null
  })
  const [board, setBoard] = useState(() => resume?.board ?? dealBoard(pool))
  const [selected, setSelected] = useState(null)
  const [matched, setMatched] = useState(() => new Set(resume?.matched))
  const [wrong, setWrong] = useState([])
  const [startedAt, setStartedAt] = useState(null)
  // Time played before this visit, counted again once the next pick starts the clock.
  const [carried, setCarried] = useState(resume?.elapsed ?? 0)
  const [now, setNow] = useState(0)
  const [penalty, setPenalty] = useState(resume?.penalty ?? 0)
  const [penaltyFlash, setPenaltyFlash] = useState(0)
  const [finished, setFinished] = useState(null)
  const [saveState, setSaveState] = useState(null)
  const tileRefs = useRef(new Map())
  const resultHeading = useRef(null)
  const wrongTimer = useRef(null)
  const snapshot = useRef(null)
  const pairs = board.cards.length
  const best = records.best.find(record => record.total === pairs)
  const bestMs = best ? best.durationMs ?? best.durationSeconds * 1000 : null
  const elapsed = finished ? finished.durationMs : startedAt ? now - startedAt + penalty : carried + penalty
  const resumed = Boolean(resume) && carried > 0 && !startedAt
  const playing = !finished && (startedAt || carried > 0 || matched.size > 0)
  snapshot.current = playing ? () => ({
    v: 1, pool: cardSetKey(pool), cards: board.cards.map(card => card.id), tiles: board.tiles.map(tile => [tile.cardId, tile.side]),
    matched: [...matched], penalty, elapsedMs: startedAt ? Date.now() - startedAt : carried,
  }) : null

  useEffect(() => {
    if (!startedAt || finished) return
    const handle = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(handle)
  }, [finished, startedAt])

  useEffect(() => () => window.clearTimeout(wrongTimer.current), [])

  useEffect(() => {
    if (finished) resultHeading.current?.focus({preventScroll: true})
  }, [finished])

  // Kept after every pair and miss, and again with the time so far when the game is left: back to
  // the modes, to another page, or by closing the tab.
  useEffect(() => {
    if (finished) onSave?.(null)
    else if (snapshot.current) onSave?.(snapshot.current())
  }, [finished, matched, penalty, startedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // A kept game whose cards have changed since cannot be laid out again; a new one is dealt.
    if (saved && !resume) onSave?.(null)
    const keep = () => { if (snapshot.current) onSave?.(snapshot.current()) }
    const hidden = () => { if (document.visibilityState === 'hidden') keep() }
    window.addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', hidden)
      keep()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function replay() {
    window.clearTimeout(wrongTimer.current)
    setBoard(dealBoard(pool))
    setSelected(null)
    setMatched(new Set())
    setWrong([])
    setStartedAt(null)
    setCarried(0)
    setPenalty(0)
    setFinished(null)
    setSaveState(null)
    onSave?.(null)
  }

  async function finish(time, start, misses) {
    const durationMs = time - start + misses * 1000
    const result = {durationMs, misses, isBest: bestMs == null || durationMs < bestMs, previousBest: bestMs}
    setFinished(result)
    if (!personal) return
    setSaveState('saving')
    try {
      await onRecord({cardIds: board.cards.map(card => card.id), durationMs})
      setSaveState('saved')
    } catch {
      setSaveState('error')
    }
  }

  function pick(tile) {
    if (finished || matched.has(tile.cardId) || wrong.length) return
    const time = Date.now()
    const start = startedAt ?? time - carried
    if (!startedAt) {
      setStartedAt(start)
      setNow(time)
    }
    if (!selected) return setSelected(tile)
    if (selected.key === tile.key) return setSelected(null)
    if (selected.side === tile.side) return setSelected(tile)
    if (selected.cardId === tile.cardId) {
      const next = new Set(matched).add(tile.cardId)
      setMatched(next)
      setSelected(null)
      if (next.size === pairs) {
        finish(time, start, penalty / 1000)
        return
      }
      if (tileRefs.current.get(tile.key) === document.activeElement || tileRefs.current.get(selected.key) === document.activeElement) {
        const following = board.tiles.find(item => !next.has(item.cardId))
        if (following) window.requestAnimationFrame(() => tileRefs.current.get(following.key)?.focus())
      }
      return
    }
    setWrong([selected.key, tile.key])
    setPenalty(value => value + 1000)
    setPenaltyFlash(value => value + 1)
    setSelected(null)
    wrongTimer.current = window.setTimeout(() => setWrong([]), 460)
  }

  if (finished) return <div className="qb-study-result qb-fs-match-result">
    {finished.isBest && <Celebration />}
    <div className="qb-study-emblem"><Trophy size={28} /></div>
    <h2 ref={resultHeading} tabIndex="-1">게임 완료</h2>
    <strong className="qb-fs-score">{recordText(finished.durationMs)}</strong>
    {finished.isBest && <span className="qb-fs-best-stamp">{finished.previousBest == null ? '첫 기록' : '최고 기록 경신'}</span>}
    <p>{pairs}쌍 · 실수 {finished.misses}번{finished.misses ? ` (+${finished.misses}초)` : ''}{!finished.isBest && bestMs != null ? ` · 최고 기록 ${recordText(bestMs)}` : ''}</p>
    {personal && saveState && <p className="qb-fs-save-state" role="status">
      {saveState === 'saving' ? '기록을 저장하고 있습니다.' : saveState === 'saved' ? '내 기록에 저장되었습니다.' : '기록을 저장하지 못했습니다.'}
    </p>}
    <div className="qb-section-actions">
      <button type="button" className="qb-action" onClick={onDone}>학습 모드</button>
      <button type="button" className="qb-action qb-primary" onClick={replay}><RotateCcw size={15} /> 다시 하기</button>
    </div>
  </div>

  return <div className="qb-fs-match">
    <div className="qb-fs-match-bar">
      <span className="qb-fs-match-time" role="timer" aria-label={'기록 ' + recordText(elapsed)}><Timer size={17} /> {recordText(elapsed)}
        {penaltyFlash > 0 && <span className="qb-fs-penalty" key={penaltyFlash} aria-hidden="true">+1초</span>}
      </span>
      <span className="qb-fs-match-count">{matched.size} / {pairs}쌍</span>
      {bestMs != null && <span className="qb-fs-match-best"><Trophy size={15} /> 최고 {recordText(bestMs)}</span>}
      {resumed && <button type="button" className="qb-action qb-fs-match-new" onClick={replay}><RotateCcw size={14} /> 새 게임</button>}
    </div>
    <p className="qb-fs-match-hint" aria-live="polite">{wrong.length ? '짝이 아니에요. 1초가 더해졌어요.' : startedAt ? '앞면과 뒷면을 차례로 눌러 짝을 맞추세요.'
      : resumed ? '하던 게임을 이어서 해요. 카드를 누르면 시간이 다시 흘러요.' : '카드를 누르면 시간이 흐르기 시작해요.'}</p>
    <div className="qb-fs-match-grid" data-size={board.tiles.length}>
      {board.tiles.map((tile, position) => {
        const done = matched.has(tile.cardId)
        const state = done ? 'matched' : wrong.includes(tile.key) ? 'wrong' : selected?.key === tile.key ? 'selected' : undefined
        return <button key={board.id + tile.key} type="button" className="qb-fs-tile" data-side={tile.side} data-state={state}
          style={{'--i': position}} ref={element => { if (element) tileRefs.current.set(tile.key, element); else tileRefs.current.delete(tile.key) }}
          aria-pressed={selected?.key === tile.key} disabled={done}
          aria-label={(tile.side === 'front' ? '앞면 ' : '뒷면 ') + tile.text + (done ? ', 맞춤' : '')}
          onClick={() => pick(tile)}>
          <CardImage value={tile.image} alt="" />
          <span>{tile.text}</span>
        </button>
      })}
    </div>
  </div>
}

// 회차 of a set of cards in 암기, 리콜 or 스펠: the pass under way is the one after the pass every
// card has finished, and `done` counts the cards already done in it. When the last card of a pass
// is done, the next pass starts over with every card.
function studyPass(cards, levelOf) {
  if (!cards.length) return {round: 1, done: 0, total: 0}
  const levels = cards.map(levelOf)
  const finished = Math.min(...levels)
  return {round: finished + 1, done: levels.filter(level => level > finished).length, total: cards.length}
}

// 암기 초기화: asked in the page, since phones and in-app browsers may not show a native confirm.
const OTHER_FAMILIES = {memorize: '리콜·스펠', recall: '암기·스펠', spell: '암기·리콜'}

function ResetDialog({family = 'memorize', label, count, round, busy, error, restart = true, onReset, onCancel}) {
  const name = FAMILY_NAMES[family]
  const dialog = useRef(null)
  const titleId = useId()
  const textId = useId()
  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal()
  }, [])
  return <dialog ref={dialog} className="qb-keyboard-dialog qb-confirm-dialog" aria-labelledby={titleId} aria-describedby={textId}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}
    onClick={event => {
      const box = event.currentTarget.getBoundingClientRect()
      const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom
      if (event.target === event.currentTarget && outside && !busy) onCancel()
    }}>
    <header><h2 id={titleId}>{restart ? `${name}${family === 'memorize' ? '를' : '을'} 처음부터 할까요?` : `${name} 진도를 초기화할까요?`}</h2></header>
    <p id={textId}><b>{label}</b> {count}장의 {name} 진도{round > 1 ? `(지금 ${round}회차)` : ''}를 지우고 {restart ? '1회차부터 다시 시작합니다' : '1회차 0%로 돌립니다'}. 복습 일정과 {OTHER_FAMILIES[family]} 진도는 그대로 둡니다.</p>
    {error && <p className="qb-error" role="alert">{error}</p>}
    <div className="qb-actions">
      <button type="button" className="qb-button" onClick={onCancel} disabled={busy} autoFocus>취소</button>
      <button type="button" className="qb-button qb-danger-button" onClick={onReset} disabled={busy}><RotateCcw size={15} /> {busy ? '초기화하는 중…' : '초기화'}</button>
    </div>
  </dialog>
}

export default function FlashcardStudy({ material, progress = [], modes: familyRows = [], loading = false, saveResult, resetStudy, notify, preview, api, route, header, footer, selectedIds, favoritesVersion = 0, storageKey = null }) {
  const cards = material.cards ?? []
  const progressByCard = useMemo(() => new Map(progress.map((item) => [item.cardId, item])), [progress])
  const familyByCard = useMemo(() => {
    const map = new Map()
    for (const row of familyRows) {
      const entry = map.get(row.cardId) ?? {rounds: {}}
      map.set(row.cardId, {...entry, [row.mode]: row.passed, rounds: {...entry.rounds, [row.mode]: row.rounds ?? Number(row.passed)}})
    }
    return map
  }, [familyRows])
  // The 회차 a card has finished in a study family (암기, 리콜, 스펠).
  const passLevel = (family) => (card) => familyByCard.get(card.id)?.rounds?.[family] ?? 0
  const isDue = (card) => {
    const item = progressByCard.get(card.id)
    return !item?.dueAt || new Date(item.dueAt) <= new Date()
  }
  const deckMastered = cards.filter((card) => progressByCard.get(card.id)?.streak >= 3).length
  const weakCards = cards.filter((card) => ['again', 'hard'].includes(progressByCard.get(card.id)?.result))
  const [mode, setMode] = useState(null)
  const [scope, setScope] = useState('all')
  const [section, setSection] = useState(null)
  const [preferences, setPreferences] = useState(defaultPreferences)
  const [cardDirection, setCardDirection] = useState('forward')
  const [favorites, setFavorites] = useState([])
  const [history, setHistory] = useState({sessions: [], matches: {recent: [], best: []}})
  const [loadingHistory, setLoadingHistory] = useState(!preview)
  const [historyError, setHistoryError] = useState(false)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [starSaving, setStarSaving] = useState(false)
  const [queue, setQueue] = useState([])
  const [index, setIndex] = useState(0)
  const [round, setRound] = useState(1)
  const [roundTotal, setRoundTotal] = useState(0)
  // 회차 of the running 암기, 리콜 or 스펠 (the 라운드 above repeat the cards missed within 암기).
  const [cycle, setCycle] = useState(1)
  const [skippedCount, setSkippedCount] = useState(0)
  const [resetting, setResetting] = useState(null)
  const [flipped, setFlipped] = useState(false)
  const [input, setInput] = useState('')
  const [draftAnswer, setDraftAnswer] = useState(null)
  const [results, setResults] = useState([])
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [choices, setChoices] = useState([])
  const [letters, setLetters] = useState([])
  const [picked, setPicked] = useState([])
  const [matchPool, setMatchPool] = useState(null)
  const [busy, setBusy] = useState(false)
  const [autoAdvancePending, setAutoAdvancePending] = useState(false)
  const [minutes, setMinutes] = useState(5)
  const [testRun, setTestRun] = useState(null)
  const [testRemaining, setTestRemaining] = useState(null)
  const [testFinishedAt, setTestFinishedAt] = useState(null)
  const [saveState, setSaveState] = useState(null)
  const [saveRetry, setSaveRetry] = useState(0)
  // A 테스트 or 매칭 game left unfinished in this deck, as kept in the browser.
  const [savedTest, setSavedTest] = useState(null)
  const [savedMatch, setSavedMatch] = useState(null)
  const placeKey = storageKey && storageKey + ':place'
  const testKey = storageKey && storageKey + ':test'
  const matchKey = storageKey && storageKey + ':match'
  const testSnapshot = useRef(null)
  const answerId = useId()
  const cardFace = useRef(null)
  const swipeWrap = useRef(null)
  const answerField = useRef(null)
  const nextAnswer = useRef(null)
  const resultHeading = useRef(null)
  const modeStage = useRef(null)
  const cardStage = useRef(null)
  const progressLock = useRef(false)
  const autoAdvance = useRef(null)
  const studyRoot = useRef(null)
  const keysDialog = useRef(null)
  // Whether focus last moved with a pointer press rather than Tab. A control clicked with the
  // mouse keeps focus, and the browser outlines it (a blue box) as soon as a key is pressed;
  // the study shortcuts still apply then, as they do with nothing focused.
  const pointerFocus = useRef(false)
  useEffect(() => {
    const pointer = () => { pointerFocus.current = true }
    const tab = (event) => { if (event.key === 'Tab') pointerFocus.current = false }
    window.addEventListener('pointerdown', pointer, true)
    window.addEventListener('keydown', tab, true)
    return () => {
      window.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('keydown', tab, true)
    }
  }, [])

  const exampleCount = cards.filter(hasExample).length
  const present = preferences.present === 'example' && !exampleCount ? 'back' : preferences.present
  // The side a card asks with; 예문 제시 asks for the front, like 의미 제시.
  const side = present === 'front' ? 'front' : 'back'
  // The face a typed or picked answer is checked against (듣고 쓰기 always asks for the front).
  const answerSide = mode === 'listen' ? 'front' : otherSide(side)
  const current = queue[index]
  const flipMode = mode === 'flip' || mode === 'review'
  const quizMode = QUIZ_MODES.has(mode)
  const running = Boolean(mode && mode !== 'test-setup' && mode !== 'match')
  const finished = running && (index >= queue.length || Boolean(mode === 'test' && testFinishedAt))
  const canUseCardHelp = Boolean(current && !finished && !busy
    && (mode === 'flip' || (mode === 'review' && flipped) || (quizMode && draftAnswer)))
  const visibleSide = flipped ? otherSide(side) : side
  const activeMode = MODES[mode]
  const selectedSet = useMemo(() => new Set(selectedIds ?? []), [selectedIds])
  const selectedCards = cards.filter(card => selectedSet.has(card.id))
  const favoriteCards = cards.filter(card => favorites.includes(card.id))
  const sections = scope === 'all' ? chunk(cards, preferences.sectionSize) : []
  const activeSection = section != null && section < sections.length ? section : null
  const activeCards = scope === 'favorites' ? favoriteCards : scope === 'weak' ? weakCards
    : scope === 'selected' ? selectedCards : activeSection != null ? sections[activeSection] : cards
  const dueCards = activeCards.filter(isDue)
  const pausedTest = useMemo(() => resumableTest(savedTest, cards), [savedTest, cards])
  const pausedLeft = pausedTest ? Math.ceil((pausedTest.limitSeconds * 1000 - pausedTest.elapsedMs) / 1000) : 0
  const activeLabel = scope !== 'all' ? scopeLabels[scope]
    : activeSection != null ? `${activeSection + 1}구간 · ${activeSection * preferences.sectionSize + 1}–${activeSection * preferences.sectionSize + activeCards.length}번` : '전체 카드'
  const currentResult = results.find(result => result.index === index)
  const position = finished ? queue.length : Math.min(index, queue.length)
  const personalApi = !preview && api && route
  const recordedTest = mode === 'test' ? history.sessions.find(session => session.id === testRun?.id) : null
  const recallPlans = useMemo(() => Object.fromEntries(
    PRESENTATIONS.map(([presentation]) => [presentation, makeRecallPlan(cards, presentation)])
  ), [cards])
  const recallPlan = recallPlans[present]
  const choiceReady = activeCards.some(card => canRecall(recallPlan, card))
  // The cards a mode's 회차 goes through: 리콜 only asks the cards it can make choices for.
  const passCardsOf = (passMode) => passMode === 'multiple' ? activeCards.filter(card => canRecall(recallPlan, card)) : activeCards

  function recallPresentationAvailable(presentation) {
    return mode !== 'multiple' || queue.slice(index).every(card => canRecall(recallPlans[presentation], card))
  }

  // Per-card outcome of this run: every answer in order, so a card that was missed and
  // then answered again keeps both the first miss and the later recovery.
  const answersByCard = useMemo(() => {
    const map = new Map()
    for (const result of results) map.set(result.card.id, [...(map.get(result.card.id) ?? []), result])
    return map
  }, [results])
  const runCards = useMemo(() => [...new Map(queue.map(card => [card.id, card])).values()], [queue])

  useEffect(() => () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    window.clearTimeout(autoAdvance.current)
  }, [])

  useEffect(() => {
    let sectionSize = defaultPreferences.sectionSize
    try {
      const saved = JSON.parse(window.localStorage.getItem(preferenceKey) || 'null')
      if (saved) {
        sectionSize = validSectionSize(saved.sectionSize) ? saved.sectionSize : defaultPreferences.sectionSize
        setPreferences({
          present: PRESENTATIONS.some(([key]) => key === saved.present) ? saved.present : saved.startSide === 'back' ? 'back' : 'front',
          shuffle: saved.shuffle === true,
          autoplay: saved.autoplay === true,
          retry: saved.retry !== false,
          sectionSize,
        })
      }
    } catch {
      // Storage can be unavailable in a private browser session.
    }
    // The 구간 or 학습할 카드 open when the learner last left this deck (cards picked in the deck's
    // card list, applied just below, still come first). A 구간 counts only with the same 구간 size.
    const place = readStored(placeKey)
    if (place && ['all', 'favorites', 'weak'].includes(place.scope)) {
      setScope(place.scope)
      if (place.scope === 'all' && Number.isInteger(place.section) && place.section >= 0 && place.sectionSize === sectionSize) setSection(place.section)
    }
    setSavedTest(readStored(testKey))
    setSavedMatch(readStored(matchKey))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedIds?.length) {
      setScope(value => value === 'selected' ? 'all' : value)
      return
    }
    setScope('selected')
    setSection(null)
  }, [selectedIds])

  useEffect(() => {
    if (flipMode && current && !finished && preferences.autoplay && 'speechSynthesis' in window) speakFace(current, visibleSide, notify)
  }, [current, finished, flipMode, notify, preferences.autoplay, visibleSide])

  useEffect(() => {
    if (mode === 'listen' && current && !finished && 'speechSynthesis' in window) speakCard(current, notify)
  }, [current, finished, index, mode, notify])

  useEffect(() => () => window.clearTimeout(autoAdvance.current), [index, mode])

  // While a mode runs the class chrome steps aside, like the exam focus mode.
  const studying = Boolean(mode)
  useEffect(() => {
    if (!studying) return
    const root = document.documentElement
    root.dataset.qbFocus = 'study'
    return () => {
      if (root.dataset.qbFocus === 'study') delete root.dataset.qbFocus
    }
  }, [studying])

  function choosePlace(nextScope, nextSection) {
    setScope(nextScope)
    setSection(nextSection)
    if (nextScope !== 'selected') writeStored(placeKey, {scope: nextScope, section: nextSection, sectionSize: preferences.sectionSize})
  }

  function storeTest(value) {
    setSavedTest(value)
    writeStored(testKey, value)
  }

  function storeMatch(value) {
    setSavedMatch(value)
    writeStored(matchKey, value)
  }

  function changePreferences(change) {
    const next = {...preferences, ...change}
    setPreferences(next)
    if ('sectionSize' in change && change.sectionSize !== preferences.sectionSize) setSection(null)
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
  }, [api, favoritesVersion, notify, personalApi, route])

  useEffect(() => {
    if (!personalApi) return
    let active = true
    api(route + '/sessions').then(data => {
      if (active) {
        setHistory({sessions: data.sessions, matches: data.matches ?? {recent: [], best: []}})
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

  // A 테스트 under way is kept after every answer, and again with the time used so far whenever it
  // is left (back to the modes, another page, a closed tab). Its clock stands still until it is
  // taken up again. Once it ends, by the last answer or the time running out, it is let go.
  testSnapshot.current = mode === 'test' && testRun && !testFinishedAt && index < queue.length ? () => ({
    v: 1, id: testRun.id, label: testRun.label, limitSeconds: testRun.limitSeconds, answerSide: testRun.answerSide, present,
    elapsedMs: Math.min(Math.max(0, Date.now() - testRun.startedAt), testRun.limitSeconds * 1000),
    queue: queue.map(card => card.id), index,
    results: results.map(result => ({index: result.index, cardId: result.card.id, correct: result.correct, answer: result.answer ?? '', rating: result.rating})),
  }) : null
  useEffect(() => {
    if (mode !== 'test' || !testRun) return
    if (testSnapshot.current) storeTest(testSnapshot.current())
    else storeTest(null)
  }, [index, mode, results, testFinishedAt, testRun]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const keep = () => { if (testSnapshot.current) writeStored(testKey, testSnapshot.current()) }
    const hidden = () => { if (document.visibilityState === 'hidden') keep() }
    window.addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', hidden)
      keep()
    }
  }, [testKey])

  useEffect(() => {
    if (!personalApi || mode !== 'test' || !testRun || !testFinishedAt || !finished || queue.length === 0) return
    let active = true
    setSaveState('saving')
    const body = {
      id: testRun.id, mode: 'timed-test', answerSide: testRun.answerSide,
      answers: queue.map(card => ({cardId: card.id, answer: answersByCard.get(card.id)?.at(-1)?.answer ?? ''})),
      durationSeconds: Math.max(0, Math.floor((testFinishedAt - testRun.startedAt) / 1000)), limitSeconds: testRun.limitSeconds,
    }
    api(route + '/sessions', {method: 'POST', body}).then(({session}) => {
      if (active) {
        setHistory(previous => ({...previous, sessions: [session, ...previous.sessions.filter(item => item.id !== session.id)]}))
        setSaveState('saved')
      }
    }).catch(() => {
      if (active) setSaveState('error')
    })
    return () => {active = false}
  }, [answersByCard, api, finished, mode, personalApi, queue, route, saveRetry, testFinishedAt, testRun])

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

  function stopAutoAdvance() {
    window.clearTimeout(autoAdvance.current)
    autoAdvance.current = null
    setAutoAdvancePending(false)
  }

  function prepareCard(card, currentMode, presentation = present) {
    stopAutoAdvance()
    setInput('')
    setDraftAnswer(null)
    setFlipped(false)
    setPicked([])
    if (!card) return
    if (currentMode === 'multiple') setChoices(recallOptions(card, recallPlans[presentation]))
    if (currentMode === 'spell') {
      // Tiles spell the first listed meaning; spaces need no tile, since spacing is not marked.
      const tiles = graphemes(firstAnswer(answerOf(card, presentation === 'front' ? 'front' : 'back'))).filter(value => value.trim())
      setLetters(shuffled(tiles.map((value, place) => ({ value, position: place }))))
    }
  }

  // 학습 방법 can change in the middle of a mode; an unanswered card is asked again the new way.
  function changePresent(next) {
    if ((mode === 'multiple' && draftAnswer) || !recallPresentationAvailable(next)) return
    changePreferences({present: next})
    if (mode && current && !draftAnswer && !currentResult && !finished) prepareCard(current, mode, next)
  }

  async function transitionMode(nextMode, prepare) {
    if (progressLock.current) return
    progressLock.current = true
    setBusy(true)
    try {
      await leaveMotion(modeStage.current)
      prepare?.()
      setMode(nextMode)
      window.scrollTo({top: 0})
    } finally {
      progressLock.current = false
      setBusy(false)
    }
  }

  // 암기, 리콜 and 스펠 from the mode bar pick up the current 회차: the cards already done in it are
  // left out (so leaving and coming back goes on where it stopped), and once all of them are, the
  // next 회차 starts with every card. `pass` sets the 회차 of a run outright (after 처음부터);
  // repeating missed cards (`subset`) of the running family stays in the same 회차.
  function start(nextMode, subset, nextRound = 1, pass) {
    let pool = subset ?? (nextMode === 'review' ? dueCards : activeCards)
    const family = PASS_FAMILIES[nextMode]
    let nextCycle = pass ?? cycle
    let skipped = 0
    if (family && pass == null && !(subset && PASS_FAMILIES[mode] === family)) {
      const passCards = passCardsOf(nextMode)
      nextCycle = studyPass(passCards, passLevel(family)).round
      if (!subset) {
        pool = passCards.filter(card => passLevel(family)(card) < nextCycle)
        skipped = passCards.length - pool.length
      }
    }
    const eligible = nextMode === 'multiple' ? pool.filter(card => canRecall(recallPlan, card)) : pool
    if (!eligible.length) return
    transitionMode(nextMode, () => {
      if (family) setCycle(nextCycle)
      if (family && !subset) setSkippedCount(skipped)
      if (nextMode === 'match') {
        // A game left unfinished on these same cards goes on where it stopped.
        const saved = savedMatch?.v === 1 && savedMatch.pool === cardSetKey(eligible) ? savedMatch : null
        setMatchPool({id: crypto.randomUUID(), cards: eligible, saved})
        return
      }
      const shuffleDeck = nextMode === 'test' || preferences.shuffle
      const items = shuffleDeck ? shuffled(eligible) : [...eligible]
      if (nextMode === 'test') {
        const startedAt = Date.now()
        const limitSeconds = minutes * 60
        setTestRun({id: crypto.randomUUID(), startedAt, deadline: startedAt + limitSeconds * 1000, limitSeconds, answerSide: otherSide(side), label: activeLabel})
        setTestRemaining(limitSeconds)
        setTestFinishedAt(null)
        setSaveState(null)
      }
      setQueue(items)
      setResults([])
      setIndex(0)
      setRound(nextRound)
      if (nextRound === 1) setRoundTotal(items.length)
      setStreak(0)
      setBestStreak(0)
      setCardDirection('start')
      prepareCard(items[0], nextMode)
    })
  }

  // Takes up a paused 테스트 at the question it stopped on, with the time it had left and the
  // 학습 방법 it was asked in.
  function resumeTest() {
    const saved = pausedTest
    if (!saved || busy) return
    const byId = new Map(cards.map(card => [card.id, card]))
    const items = saved.queue.map(id => byId.get(id))
    const presentation = PRESENTATIONS.some(([key]) => key === saved.present) && (saved.present !== 'example' || exampleCount) ? saved.present : present
    transitionMode('test', () => {
      const startedAt = Date.now() - saved.elapsedMs
      setTestRun({id: saved.id, startedAt, deadline: startedAt + saved.limitSeconds * 1000, limitSeconds: saved.limitSeconds,
        answerSide: saved.answerSide === 'front' ? 'front' : 'back', label: saved.label})
      setTestRemaining(Math.ceil((saved.limitSeconds * 1000 - saved.elapsedMs) / 1000))
      setTestFinishedAt(null)
      setSaveState(null)
      if (presentation !== present) changePreferences({present: presentation})
      setQueue(items)
      setResults(saved.results.map(result => ({index: result.index, card: byId.get(result.cardId), correct: Boolean(result.correct), answer: result.answer, rating: result.rating})))
      setIndex(saved.index)
      setRound(1)
      setRoundTotal(items.length)
      setStreak(0)
      setBestStreak(0)
      setCardDirection('start')
      prepareCard(items[saved.index], 'test', presentation)
    })
  }

  async function moveDirection(delta) {
    const nextIndex = index + delta
    if (!flipMode || progressLock.current || nextIndex < 0 || nextIndex > queue.length) return
    const direction = delta < 0 ? 'back' : 'forward'
    progressLock.current = true
    setBusy(true)
    try {
      // Card to card, the old card fades out quickly while the new one slides in after it.
      // Into the results, the whole stage leaves first, as the results replace all of it.
      const standIn = nextIndex < queue.length ? cardStandIn(swipeWrap.current) : null
      if (standIn) slideAway(standIn.copy, direction, standIn.from).then(() => standIn.copy.remove())
      else await leaveMotion(cardStage.current, direction)
      setCardDirection(direction)
      setIndex(nextIndex)
      prepareCard(queue[nextIndex], mode)
    } finally {
      progressLock.current = false
      setBusy(false)
    }
  }

  // Records one answer. Saving and the exit motion run together so a slow network does
  // not hold the card in place; a failed save cancels the motion and keeps the card.
  // A sorted 암기·복습 card flies off as a stand-in and the next card comes up from underneath
  // at once; the answer is saved meanwhile, and if that fails the sorted card comes back.
  async function confirmCard(result, answer = draftAnswer, motion = null) {
    const submittedAt = Date.now()
    if (!current || progressLock.current || currentResult || (mode === 'test' && submittedAt >= testRun.deadline)) return false
    stopAutoAdvance()
    progressLock.current = true
    setBusy(true)
    let standIn = null
    try {
      const correct = ['good', 'easy'].includes(result)
      const tries = answersByCard.get(current.id)?.length ?? 0
      const retry = quizMode && !correct && preferences.retry && tries < 2
      const nextQueue = retry ? [...queue, current] : queue
      const flyDirection = motion?.direction ?? (flipMode ? (correct ? 'know' : 'unknown') : null)
      const moving = mode !== 'test' || Date.now() + 300 < testRun.deadline
      const entry = { index, card: current, correct, answer: answer?.value, rating: result }
      const saving = preview ? null : saveResult(current.id, mode, result, PASS_FAMILIES[mode] ? cycle : undefined)
      const last = index + 1 >= nextQueue.length
      standIn = moving && flyDirection && !last && !retry && mode !== 'test' ? cardStandIn(swipeWrap.current) : null
      if (standIn) {
        flyOut(standIn.copy, flyDirection, motion?.fromX ?? 0, standIn.from).then(() => standIn.copy.remove())
        setResults(previous => [...previous, entry])
        setCardDirection('deal')
        setIndex(index + 1)
        prepareCard(nextQueue[index + 1], mode)
        try {
          await saving
        } catch (error) {
          setResults(previous => previous.filter(item => item !== entry))
          setCardDirection('back')
          setIndex(index)
          prepareCard(current, mode)
          throw error
        }
        return true
      }
      const animate = !moving ? null
        : flyDirection ? flyOut(swipeWrap.current, flyDirection, motion?.fromX ?? 0) : leaveMotion(cardStage.current, 'forward')
      const [saved] = await Promise.allSettled([saving, animate])
      if (saved.status === 'rejected') throw saved.reason
      setResults([...results, entry])
      if (retry) setQueue(nextQueue)
      setCardDirection('forward')
      setIndex(index + 1)
      if (mode === 'test' && index + 1 === queue.length) setTestFinishedAt(submittedAt)
      prepareCard(nextQueue[index + 1], mode)
      return true
    } catch (error) {
      standIn?.copy.remove()
      swipeWrap.current?.style.setProperty('--qb-swipe', '0')
      notify(error.message, 'error')
      return false
    } finally {
      progressLock.current = false
      setBusy(false)
    }
  }

  function submitAnswer(value) {
    if (progressLock.current || draftAnswer || !current) return
    const expected = mode === 'listen' ? current.front : answerOf(current, side)
    const correct = (mode === 'multiple' && value === expected) || answerMatches(value, expected)
    const feedback = { value, expected, correct, pair: correct ? '' : answerPair(cards, value, answerSide, current) }
    if (mode === 'test') {
      confirmCard(correct ? 'good' : 'again', feedback)
      return
    }
    setDraftAnswer(feedback)
    if (correct) {
      setStreak(streak + 1)
      setBestStreak(Math.max(bestStreak, streak + 1))
      setAutoAdvancePending(true)
      autoAdvance.current = window.setTimeout(() => confirmCard('good', feedback), AUTO_ADVANCE_MS)
    } else {
      setStreak(0)
    }
  }

  function swipe(direction, fromX) {
    if (!current || currentResult) return Promise.resolve(false)
    const result = direction === 'know' ? 'good' : 'again'
    return confirmCard(result, null, {direction, fromX})
  }

  // A short press on the button a key stands for, so keyboard answers feel like clicks.
  function flash(name) {
    const button = studyRoot.current?.querySelector(`[data-shortcut="${name}"]`)
    if (!button?.animate || button.disabled) return
    button.animate(reducedMotion()
      ? [{filter: 'brightness(.9)'}, {filter: 'none'}]
      : [{transform: 'scale(.93)'}, {transform: 'scale(1.03)', offset: .55}, {transform: 'none'}],
    {duration: 280, easing: 'cubic-bezier(.2,.8,.3,1)'})
  }

  function openKeys() {
    if (!keysDialog.current?.open) keysDialog.current?.showModal()
  }

  // Study shortcuts. Listening in the capture phase lets "?" open this mode's list instead of the
  // workspace's general one, and Esc leave the mode before anything else reacts to it.
  useEffect(() => {
    if (!mode) return
    function handleKey(event) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey) return
      // Alt+S / Alt+A in every mode, read by physical key so macOS Option letters count too.
      const command = event.altKey && !event.shiftKey ? {KeyS: 'star', KeyA: 'speak'}[event.code] : null
      if (event.altKey && !command) return
      const target = event.target
      if (target.closest?.('dialog, [role="dialog"]') || studyRoot.current?.querySelector('.qb-ai-panel:not([hidden])')) return
      const inStudy = target === document.body || target === document.documentElement || target.closest?.('.qb-study')
      if (!inStudy) return
      // Text boxes always keep their keys. A list, check box or slider keeps them only when reached
      // with the keyboard; clicked with the mouse (to change 학습 방법, say), the shortcuts win.
      const textEntry = target.matches?.('input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=reset]), textarea, [contenteditable]:not([contenteditable="false"])')
      const picker = target.matches?.('select, input:is([type=checkbox], [type=radio], [type=range])')
      const typing = Boolean(textEntry || (picker && !pointerFocus.current))
      const key = event.key
      const letter = key.length === 1 ? key.toLocaleLowerCase() : ''
      const press = (action) => {
        event.preventDefault()
        event.stopPropagation()
        action()
      }

      if (key === 'Escape') {
        if (!busy && saveState !== 'saving') press(exit)
        return
      }
      const speak = () => {
        flash('speak')
        if (mode === 'listen') speakCard(current, notify)
        else speakFace(current, flipMode ? visibleSide : side, notify)
      }
      const star = () => { flash('star'); toggleFavorite(current) }
      if (command) {
        // Swallow the combination even when it does nothing, so it never types a letter.
        return press(() => {
          if (event.repeat || finished || !current) return
          if (command === 'speak') speak()
          else if (canStar && !starSaving && !busy) star()
        })
      }
      // "?" in an empty answer box opens the list instead of typing itself.
      if (typing && key === '?' && !target.value && !event.repeat) return press(openKeys)
      if (typing || event.repeat) return
      if (key === '?' || (event.shiftKey && event.code === 'Slash')) return press(openKeys)
      if (busy || finished || !current) return

      // Answered quiz cards move on with → as well as Enter on the focused button.
      if (draftAnswer && quizMode && key === 'ArrowRight') return press(() => confirmCard(draftAnswer.correct ? 'good' : 'again'))

      // Until a spelling is checked, letter keys pick tiles.
      if (mode === 'spell' && !draftAnswer) {
        if (key === 'Backspace' && picked.length) return press(() => setPicked(previous => previous.slice(0, -1)))
        if (key === 'Enter' && !target.matches?.('button, a') && picked.length) return press(() => submitAnswer(picked.map(item => item.value).join('')))
        if (key.length === 1) {
          const find = (chosen) => letters.find(item => !chosen.includes(item) && item.value === key)
            ?? letters.find(item => !chosen.includes(item) && item.value.toLocaleLowerCase() === letter)
          if (find(picked)) press(() => setPicked(previous => {
            const tile = find(previous)
            return tile ? [...previous, tile] : previous
          }))
        }
        return
      }

      if (flipMode) {
        // Space flips from anywhere, except on a control reached with the keyboard, where it
        // keeps activating that control (the card itself flips on its own click). A button last
        // clicked with the mouse matches :focus-visible once a key is down, so that cannot tell.
        const keyboardControl = target.matches?.('button, a, summary') && !pointerFocus.current
        const flipKey = (key === ' ' && !keyboardControl) || key === 'ArrowUp' || key === 'ArrowDown'
        if (flipKey) return press(() => setFlipped(value => !value))
        // On a Korean layout the letter changes, but the A/D key positions do not.
        const navigationKey = !event.shiftKey && (event.code || letter)
        const previous = navigationKey === 'KeyA' || navigationKey === 'a' || key === 'Backspace' || (event.shiftKey && key === 'ArrowLeft')
        const next = navigationKey === 'KeyD' || navigationKey === 'd' || (event.shiftKey && key === 'ArrowRight')
        if (previous || next) return press(() => {
          flash(previous ? 'previous' : 'next')
          moveDirection(previous ? -1 : 1)
        })
        const canRate = !currentResult && (mode === 'flip' || flipped)
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
          const forward = key === 'ArrowRight'
          if (canRate) return press(() => {
            const result = forward ? 'good' : 'again'
            flash(result)
            confirmCard(result, null)
          })
          if (forward || index > 0) return press(() => { flash(forward ? 'next' : 'previous'); moveDirection(forward ? 1 : -1) })
          return
        }
        if (mode === 'flip' && canRate && (key === '1' || key === '2')) return press(() => {
          const result = key === '1' ? 'again' : 'good'
          flash(result)
          confirmCard(result, null)
        })
        if (mode === 'review' && canRate && /^[1-4]$/.test(key)) return press(() => {
          const result = ratings[Number(key) - 1][0]
          flash(result)
          confirmCard(result, null)
        })
      }

      if (mode === 'multiple' && !draftAnswer && /^[1-4]$/.test(key) && choices[Number(key) - 1] != null) {
        return press(() => submitAnswer(choices[Number(key) - 1].text))
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  })

  // 암기 초기화 of the cards being studied, then 암기 again from the first card of 1회차.
  // 처음부터 (in a run) or 암기 초기화 (the mode bar): one family's passes over the cards being
  // studied start over, and a running mode begins again at 1회차.
  async function resetPass() {
    const {family} = resetting
    setResetting({family, busy: true, error: ''})
    try {
      await resetStudy(family, activeCards.map(card => card.id))
    } catch (error) {
      setResetting({family, busy: false, error: error.message})
      return
    }
    setResetting(null)
    if (!mode) {
      notify(`${activeLabel} ${activeCards.length}장의 ${FAMILY_NAMES[family]} 진도를 초기화했어요.`)
      return
    }
    stopAutoAdvance()
    start(mode, activeCards, 1, 1)
    setSkippedCount(0)
  }

  function exit() {
    const pausing = testSnapshot.current
    if (pausing) storeTest(pausing())
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    stopAutoAdvance()
    transitionMode(null)
    if (pausing) notify('테스트를 멈췄어요. 테스트를 다시 누르면 남은 시간부터 이어서 풀 수 있어요.')
  }

  async function recordMatch({cardIds, durationMs}) {
    const {session} = await api(route + '/sessions', {method: 'POST', body: {id: crypto.randomUUID(), mode: 'match', cardIds, durationMs}})
    setHistory(previous => {
      const best = previous.matches.best.filter(item => item.total !== session.total)
      const prior = previous.matches.best.find(item => item.total === session.total)
      const keep = prior && prior.durationMs != null && prior.durationMs <= session.durationMs ? prior : session
      return {...previous, matches: {recent: [session, ...previous.matches.recent].slice(0, 10), best: [...best, keep]}}
    })
    return session
  }

  const currentStarred = current && favorites.includes(current.id)
  const canStar = personalApi && current && !finished
  const scopeCounts = {all: cards.length, favorites: favoriteCards.length, weak: weakCards.length, selected: selectedCards.length}
  const scopes = preview ? ['all', ...(selectedCards.length ? ['selected'] : [])]
    : ['all', 'favorites', 'weak', ...(selectedCards.length ? ['selected'] : [])]
  // Where each family's 회차 stands for the cards being studied.
  const passNow = Object.fromEntries(FAMILIES.map(([family, main]) => [family, studyPass(passCardsOf(main), passLevel(family))]))
  const familyPercent = (family) => !passNow[family].total ? 0 : Math.round(100 * passNow[family].done / passNow[family].total)
  const pairCount = mode ? 0 : matchPairCount(activeCards)
  const bestMatch = history.matches.best.find(record => record.total === pairCount)
  // The 매칭 game left unfinished on the cards being studied, which 매칭 picks up again.
  const matchWaiting = !mode && savedMatch?.v === 1 && Array.isArray(savedMatch.matched) && Array.isArray(savedMatch.cards)
    && savedMatch.pool === cardSetKey(activeCards) ? savedMatch : null
  const lastTest = history.sessions[0]

  function modeDisabled(key) {
    if (busy || !activeCards.length) return true
    if (key === 'review') return loading || !dueCards.length
    if (key === 'multiple') return !choiceReady
    if (key === 'match') return pairCount < 2
    return false
  }

  function launch(key) {
    if (key === 'test') transitionMode('test-setup')
    else start(key)
  }

  // ---- Hub: the deck's own page ----
  if (!mode) {
    return <section className="qb-study" data-view="hub" aria-label="암기카드 학습">
      {header}
      <div className="qb-fs-scene qb-fs-hub" ref={modeStage}>
        <div className="qb-fs-hub-main">
          <Overview cards={activeCards} label={activeLabel} progressByCard={progressByCard} dueCount={dueCards.length}
            goal={material.studyGoal} deckMastered={deckMastered} preview={preview} loading={loading} />
          {!!cards.length && <div className="qb-fs-toolbar">
            {scopes.length > 1 && <div className="qb-fs-scopes" role="group" aria-label="학습할 카드">
              {scopes.map(key => <button type="button" className="qb-action" key={key} aria-pressed={scope === key} onClick={() => choosePlace(key, null)}>
                {key === 'favorites' && <Star size={15} />} {scopeLabels[key]} <span>{scopeCounts[key]}</span>
              </button>)}
            </div>}
            <PresentPicker value={present} exampleCount={exampleCount} total={cards.length} onChange={changePresent} />
          </div>}
          {!cards.length && <p className="qb-empty">아직 학습할 카드가 없습니다.</p>}
          {!!cards.length && !activeCards.length && <p className="qb-empty">{scope === 'favorites' ? '구간을 펼친 카드 목록이나 학습 중에 별표를 눌러 즐겨찾기에 담을 수 있습니다.' : '틀렸거나 어렵다고 표시한 카드가 여기에 모입니다.'}</p>}
          {sections.length > 0 && <SectionList groups={sections} size={preferences.sectionSize} total={cards.length} active={activeSection}
            onSelect={(place) => choosePlace('all', place)} onSize={(size) => changePreferences({sectionSize: size})} familyByCard={familyByCard} progressByCard={progressByCard}
            favorites={favorites} canStar={Boolean(personalApi)} starSaving={starSaving} onStar={toggleFavorite} notify={notify} preview={preview} loading={loading} />}
          {!!cards.length && <PracticeSettings value={preferences} onChange={changePreferences} />}
          {!!activeCards.length && <ModeBar
            label={scope !== 'all' ? scopeLabels[scope] : activeSection != null ? `${activeSection + 1}구간` : '전체 카드'}
            count={activeCards.length}
            onClear={scope === 'all' && activeSection != null ? () => choosePlace('all', null) : null}
            percentOf={(family) => preview || loading ? null : familyPercent(family)}
            roundOf={(family) => passNow[family].round}
            meta={(key) => key === 'match' ? (matchWaiting ? `이어서 ${matchWaiting.matched.length}/${matchWaiting.cards.length}쌍`
                : bestMatch ? `최고 ${recordText(bestMatch.durationMs ?? bestMatch.durationSeconds * 1000)}` : pairCount >= 2 ? `${pairCount}쌍` : '')
              : key === 'review' ? (loading || preview ? '' : dueCards.length ? `${dueCards.length}개` : '없음')
              : key === 'test' ? (pausedTest ? `이어서 ${timeText(pausedLeft)}` : lastTest ? `최근 ${Math.round(100 * lastTest.correct / lastTest.total)}점` : `${activeCards.length}문제`) : ''}
            disabled={modeDisabled}
            reason={(key) => key === 'multiple' && !choiceReady ? '서로 다른 정답을 가진 비교 카드가 필요해요.'
              : key === 'match' && pairCount < 2 ? '카드 2장 이상 필요해요.'
              : key === 'review' && !loading && !dueCards.length ? '지금 복습할 카드가 없어요.' : ''}
            onLaunch={launch}
            onReset={personalApi && resetStudy && !loading && passNow.memorize.round + passNow.memorize.done > 1
              ? () => setResetting({family: 'memorize', busy: false, error: ''}) : null} />}
          {resetting && <ResetDialog family={resetting.family} label={activeLabel} count={activeCards.length} round={passNow[resetting.family].round}
            busy={resetting.busy} error={resetting.error} restart={false} onReset={resetPass} onCancel={() => setResetting(null)} />}
        </div>
        <aside className="qb-fs-hub-side">
          {scope !== 'all' && !!activeCards.length && <CardList cards={activeCards} title={activeLabel}
            progressByCard={progressByCard} favorites={favorites} canStar={Boolean(personalApi)} starSaving={starSaving}
            onStar={toggleFavorite} notify={notify} preview={preview} />}
          {personalApi && <Records history={history} loading={loadingHistory} error={historyError} retry={() => {
            setLoadingHistory(true)
            setHistoryVersion(value => value + 1)
          }} />}
        </aside>
      </div>
      {footer}
    </section>
  }

  // ---- A running mode ----
  const quizSummary = quizMode || mode === 'test'
  const firstTryCorrect = runCards.filter(card => answersByCard.get(card.id)?.[0]?.correct)
  const mistakes = finished ? runCards.filter(card => !answersByCard.get(card.id)?.[0]?.correct) : []
  const recovered = mistakes.filter(card => answersByCard.get(card.id)?.at(-1)?.correct)
  const lastOf = (card) => answersByCard.get(card.id)?.at(-1)
  const known = runCards.filter(card => lastOf(card)?.correct)
  const unknown = runCards.filter(card => lastOf(card) && !lastOf(card).correct)
  const skipped = runCards.filter(card => !lastOf(card))
  const remaining = runCards.filter(card => !lastOf(card)?.correct)
  const nextCardLabel = index === queue.length - 1 ? '결과 보기' : '다음'
  const perfect = finished && (mode === 'flip' ? remaining.length === 0 && results.length > 0
    : quizSummary ? runCards.length > 0 && mistakes.length === 0 : false)
  const score = mode === 'test' && queue.length ? Math.round(100 * (recordedTest?.correct ?? firstTryCorrect.length) / queue.length) : null
  // Every card being studied is done in this 회차, so the mode goes on with the next one.
  const runFamily = PASS_FAMILIES[mode]
  const runPassCards = runFamily ? passCardsOf(mode) : []
  const passDone = Boolean(runFamily && personalApi && runPassCards.length && runPassCards.every(card => passLevel(runFamily)(card) >= cycle))

  return (
    <section className="qb-study" data-view="run" ref={studyRoot} aria-label={(activeMode?.label ?? '테스트') + ' 학습'}>
      <div className="qb-fs-runbar">
        <button type="button" className="qb-action" onClick={exit} disabled={busy || saveState === 'saving'}>
          <ArrowLeft size={16} /> 학습 모드
        </button>
        {preview && <span className="qb-small-tag">교사 미리보기</span>}
        <button type="button" className="qb-action qb-fs-keys-button" onClick={openKeys} aria-keyshortcuts="?"><Keyboard size={16} /> 단축키</button>
        {route && (flipMode || quizMode) && <MaterialAiAssistant
          material={material} route={route} card={current} enabled={canUseCardHelp} onOpen={stopAutoAdvance} />}
      </div>
      <ShortcutDialog dialog={keysDialog} mode={mode} star={Boolean(personalApi)} />
      <div className="qb-fs-scene" ref={modeStage} key={mode}>
        {mode === 'test-setup' ? (
          <form className="qb-study-prompt qb-fs-test-setup" onSubmit={event => {event.preventDefault(); start('test')}}>
            {pausedTest && <div className="qb-fs-test-resume" role="group" aria-labelledby={answerId + '-resume'}>
              <strong id={answerId + '-resume'}>풀던 테스트가 있어요</strong>
              <span>{pausedTest.label ? pausedTest.label + ' · ' : ''}{pausedTest.index} / {pausedTest.queue.length}문제 풀었어요 · 남은 시간 {timeText(pausedLeft)}</span>
              <button type="button" className="qb-action qb-primary" disabled={busy} onClick={resumeTest} autoFocus>이어서 풀기 <ArrowRight size={15} /></button>
              <small>새로 시작하면 풀던 테스트는 지워져요.</small>
            </div>}
            <Clock3 size={24} />
            <h3>{pausedTest ? '새 테스트' : '테스트 시작'}</h3>
            <p>{activeLabel} · 카드 {activeCards.length}개 · {PRESENTATIONS.find(([key]) => key === present)[1]}</p>
            <PresentPicker value={present} exampleCount={exampleCount} total={cards.length} onChange={changePresent} />
            <label htmlFor={answerId}>제한 시간</label>
            <select id={answerId} className="qb-input" value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
              {[1, 3, 5, 10, 15, 30].map(value => <option key={value} value={value}>{value}분</option>)}
            </select>
            <button type="submit" className={'qb-action' + (pausedTest ? '' : ' qb-primary')} disabled={busy}>{pausedTest ? '새로 시작' : '테스트 시작'} <ArrowRight size={15} /></button>
          </form>
        ) : mode === 'match' ? (
          <>
            <div className="qb-study-progress"><div><strong>{MODES.match.label}</strong><span>{activeLabel}</span></div></div>
            <MatchGame key={matchPool.id} pool={matchPool.cards} saved={matchPool.saved} records={history.matches} personal={Boolean(personalApi)}
              onRecord={recordMatch} onSave={storeMatch} onDone={() => transitionMode(null)} />
          </>
        ) : (
          <>
            <div className="qb-study-progress">
              <div className="qb-fs-progress-heading">
                <strong>{activeMode?.label}{runFamily && cycle > 1 && <span className="qb-fs-round" data-kind="pass">{cycle}회차</span>}{mode === 'flip' && round > 1 && <span className="qb-fs-round">{round}라운드</span>}</strong>
                <div className="qb-fs-top-actions">
                  {PRESENT_MODES.has(mode) && !finished && <select className="qb-input qb-fs-present-select" aria-label="학습 방법" value={present} disabled={busy || (mode === 'multiple' && Boolean(draftAnswer))} onChange={(event) => changePresent(event.target.value)}>
                    {PRESENTATIONS.map(([key, label]) => <option key={key} value={key} disabled={(key === 'example' && !exampleCount) || !recallPresentationAvailable(key)}>{label}</option>)}
                  </select>}
                  {quizMode && streak >= 2 && !finished && <span className="qb-fs-combo" key={streak} aria-label={streak + '문제 연속 정답'}><Flame size={15} /> {streak}연속</span>}
                  {mode === 'test' && !finished && <span className={'qb-fs-timer' + (testRemaining <= 15 ? ' qb-fs-timer-low' : '')} role="timer" aria-label={'남은 시간 ' + timeText(testRemaining ?? 0)}><Clock3 size={16} />{timeText(testRemaining ?? 0)}</span>}
                  <span className="qb-fs-count">{finished ? queue.length : Math.min(index + 1, queue.length)} / {queue.length}</span>
                  {['multiple', 'write', 'spell', 'test'].includes(mode) && !finished && current && <button type="button" className="qb-action qb-fs-star" data-shortcut="speak" aria-label="발음 듣기" aria-keyshortcuts={SPEAK_KEY} title={`발음 듣기 (${SPEAK_KEY})`} onClick={() => speakFace(current, side, notify)}><Volume2 size={18} /></button>}
                  {canStar && <button type="button" className={'qb-action qb-fs-star' + (currentStarred ? ' qb-fs-starred' : '')} data-shortcut="star" aria-label="즐겨찾기" aria-keyshortcuts={STAR_KEY} title={`즐겨찾기 (${STAR_KEY})`} aria-pressed={currentStarred} disabled={starSaving} onClick={() => toggleFavorite(current)}><Star size={18} /></button>}
                </div>
              </div>
              <progress className="qb-visually-hidden" aria-label="학습 진도" max={queue.length || 1} value={position} />
              <div className="qb-fs-progress-track" aria-hidden="true"><span style={{width: 100 * position / (queue.length || 1) + '%'}} /></div>
              {runFamily && personalApi && resetStudy && !finished && (skippedCount > 0 || cycle > 1) && <div className="qb-fs-resume">
                <span>{skippedCount > 0 ? `${cycle}회차 이어서 · ${mode === 'flip' ? '외운' : '맞힌'} ${skippedCount}장은 건너뛰었어요` : `${cycle}회차 · 카드 ${runPassCards.length}장`}</span>
                <button type="button" className="qb-fs-resume-reset" disabled={busy} onClick={() => setResetting({family: runFamily, busy: false, error: ''})}><RotateCcw size={13} /> 처음부터</button>
              </div>}
            </div>
            {resetting && <ResetDialog family={resetting.family} label={activeLabel} count={activeCards.length} round={passNow[resetting.family].round}
              busy={resetting.busy} error={resetting.error} onReset={resetPass} onCancel={() => setResetting(null)} />}
            {/* In 암기 and 복습 only the card changes from card to card; the buttons under it stay. */}
            <div className="qb-fs-card-stage" key={finished ? 'complete' : flipMode ? 'cards' : index} ref={cardStage} data-direction={cardDirection} data-complete={finished}>
              {finished ? (
                <div className="qb-study-result">
                  {perfect && <Celebration />}
                  <div className="qb-study-emblem">{perfect ? <Trophy size={28} /> : <Check size={28} />}</div>
                  <h2 ref={resultHeading} tabIndex="-1">{mode === 'test' ? '테스트 결과'
                    : mode === 'flip' ? (remaining.length ? `${round}라운드 완료` : '모든 카드를 외웠어요')
                    : perfect ? '모두 맞혔어요' : '학습 완료'}</h2>
                  {score != null && <strong className="qb-fs-score">{score}점</strong>}
                  {mode === 'flip' ? <>
                    <div className="qb-fs-tally">
                      <span data-tone="good"><strong>{known.length}</strong>알아요</span>
                      <span data-tone="bad"><strong>{unknown.length}</strong>모르겠어요</span>
                      {skipped.length > 0 && <span><strong>{skipped.length}</strong>건너뜀</span>}
                    </div>
                    {!remaining.length && <p>{passDone ? `${cycle}회차를 마쳤어요. ${activeLabel} ${activeCards.length}장을 모두 외웠어요.`
                      : `${round > 1 ? `${round}라운드 만에 ` : ''}카드 ${roundTotal || runCards.length}개를 모두 외웠어요.`}</p>}
                  </> : mode === 'review' ? <p>{results.length ? `평가한 카드 ${results.length}개 중 ${known.length}개 기억함` : `카드 ${queue.length}개를 둘러봤습니다.`}</p>
                    : mode === 'test' ? <p>{recordedTest?.correct ?? firstTryCorrect.length} / {queue.length}개 정답{testFinishedAt === testRun.deadline && index < queue.length ? ' · 제한 시간 종료' : ''}</p>
                    : <>
                      <div className="qb-fs-tally">
                        <span data-tone="good"><strong>{firstTryCorrect.length}</strong>한 번에 정답</span>
                        {recovered.length > 0 && <span><strong>{recovered.length}</strong>다시 풀어 정답</span>}
                        {mistakes.length - recovered.length > 0 && <span data-tone="bad"><strong>{mistakes.length - recovered.length}</strong>오답</span>}
                        {bestStreak >= 3 && <span data-tone="streak"><strong>{bestStreak}</strong>최대 연속</span>}
                      </div>
                      {passDone && <p>{cycle}회차를 마쳤어요. {activeLabel} {runPassCards.length}장을 모두 맞혔어요.</p>}
                    </>}
                  {mode === 'test' && !preview && saveState && <p className="qb-fs-save-state" role="status">
                    {saveState === 'saving' ? '점수를 저장하고 있습니다.' : saveState === 'saved' ? '테스트 기록에 저장되었습니다.' : <>점수를 저장하지 못했습니다. <button type="button" className="qb-action" onClick={() => setSaveRetry(value => value + 1)}>다시 저장</button></>}
                  </p>}
                  {(mode === 'flip' ? remaining : mode === 'review' ? unknown : mistakes).length > 0 && (
                    <ul>
                      {(mode === 'flip' ? remaining : mode === 'review' ? unknown : mistakes).map(card => {
                        const answer = answersByCard.get(card.id)?.find(item => !item.correct)?.answer
                        const pair = answer ? answerPair(cards, answer, answerSide, card) : ''
                        return <li key={card.id}><strong>{card.front}</strong><span>{card.back}{answer ? ' · 내 답안 ' + answer + (pair ? ` (= ${pair})` : '') : mode === 'test' && !lastOf(card) ? ' · 미응답' : ''}</span></li>
                      })}
                    </ul>
                  )}
                  <div className="qb-section-actions">
                    <button type="button" className="qb-action" disabled={busy || saveState === 'saving'} onClick={() => transitionMode(null)}>학습 모드</button>
                    {mode === 'flip' && remaining.length > 0 && <button type="button" className="qb-action qb-primary" disabled={busy} onClick={() => start('flip', remaining, round + 1)}>
                      모르는 카드 {remaining.length}개로 {round + 1}라운드 <ArrowRight size={15} /></button>}
                    {mode === 'flip' && !remaining.length && <button type="button" className="qb-action qb-primary" disabled={busy} onClick={() => start('flip')}>
                      {passDone ? <>{cycle + 1}회차 시작 <ArrowRight size={15} /></> : personalApi ? <>이어서 학습 <ArrowRight size={15} /></> : <><RotateCcw size={15} /> 처음부터 다시</>}</button>}
                    {mode === 'review' && unknown.length > 0 && <button type="button" className="qb-action qb-primary" disabled={busy} onClick={() => start('review', unknown)}>어려운 카드 다시 보기</button>}
                    {quizSummary && mistakes.length > 0 && <button type="button" className="qb-action qb-primary" disabled={busy || saveState === 'saving'} onClick={() => start(mode === 'test' ? 'write' : mode, mistakes)}>틀린 카드 다시 학습</button>}
                    {quizSummary && mode !== 'test' && (passDone || !mistakes.length) && <button type="button" className={'qb-action' + (mistakes.length ? '' : ' qb-primary')} disabled={busy} onClick={() => start(mode)}>
                      {passDone ? <>{cycle + 1}회차 시작 <ArrowRight size={15} /></> : <><RotateCcw size={15} /> 한 번 더</>}</button>}
                  </div>
                </div>
              ) : flipMode ? (
                <>
                  <div className="qb-fs-card-slot" key={index} data-direction={cardDirection}>
                    <SwipeCard card={current} present={present} flipped={flipped} disabled={busy}
                      onFlip={() => { if (!progressLock.current) setFlipped(value => !value) }}
                      onSwipe={currentResult || (mode === 'review' && !flipped) ? null : swipe}
                      swipeLabels={mode === 'flip' ? ['모르겠어요', '알아요'] : ['다시', '기억함']}
                      cardRef={cardFace} wrapRef={swipeWrap} />
                  </div>
                  {mode === 'flip' ? <div className="qb-fs-know">
                    <button type="button" className="qb-fs-know-button" data-tone="bad" data-shortcut="again" aria-keyshortcuts="ArrowLeft 1" onClick={() => confirmCard('again', null)} disabled={Boolean(currentResult)}><X size={18} /> 모르겠어요 <kbd aria-hidden="true">←</kbd></button>
                    <button type="button" className="qb-action qb-fs-speak" data-shortcut="speak" title={`발음 듣기 (${SPEAK_KEY})`} aria-label="발음 듣기" aria-keyshortcuts={SPEAK_KEY} onClick={() => speakFace(current, visibleSide, notify)}><Volume2 size={18} /></button>
                    <button type="button" className="qb-fs-know-button" data-tone="good" data-shortcut="good" aria-keyshortcuts="ArrowRight 2" onClick={() => confirmCard('good', null)} disabled={Boolean(currentResult)}><Check size={18} /> 알아요 <kbd aria-hidden="true">→</kbd></button>
                  </div> : <div className="qb-study-ratings">
                    <button type="button" className="qb-action" data-shortcut="speak" title={`발음 듣기 (${SPEAK_KEY})`} aria-keyshortcuts={SPEAK_KEY} onClick={() => speakFace(current, visibleSide, notify)}><Volume2 size={17} /> 발음</button>
                    {ratings.map(([result, label], shortcut) => (
                      <button type="button" className={'qb-action' + (result === 'good' ? ' qb-primary' : '')} key={result} data-shortcut={result} aria-keyshortcuts={String(shortcut + 1) + (result === 'again' ? ' ArrowLeft' : result === 'good' ? ' ArrowRight' : '')} onClick={() => confirmCard(result, null)} disabled={!flipped || Boolean(currentResult)}><kbd aria-hidden="true">{shortcut + 1}</kbd>{label}</button>
                    ))}
                  </div>}
                  <nav className="qb-fs-card-nav" aria-label="카드 이동">
                    <button type="button" className="qb-action" data-shortcut="previous" onClick={() => moveDirection(-1)} aria-keyshortcuts="A Shift+ArrowLeft Backspace" title="이전 카드 (A 또는 Shift+←)" disabled={index === 0}>
                      <ChevronLeft size={17} aria-hidden="true" /> 이전 <kbd aria-hidden="true">A</kbd>
                    </button>
                    {currentResult && <span><Check size={15} /> {mode === 'flip' ? (currentResult.correct ? '알아요' : '모르겠어요') : ratings.find(([name]) => name === currentResult.rating)?.[1]}로 표시함</span>}
                    <button type="button" className="qb-action" data-shortcut="next" onClick={() => moveDirection(1)} aria-keyshortcuts="D Shift+ArrowRight" title={nextCardLabel + ' (D 또는 Shift+→)'}>
                      <kbd aria-hidden="true">D</kbd> {nextCardLabel} <ChevronRight size={17} aria-hidden="true" />
                    </button>
                  </nav>
                  <KeyHint mode={mode} star={Boolean(personalApi)} onOpen={openKeys} />
                </>
              ) : (
                <form className="qb-study-prompt" data-answered={draftAnswer ? (draftAnswer.correct ? 'right' : 'wrong') : undefined} onSubmit={(event) => { event.preventDefault(); submitAnswer(mode === 'spell' ? picked.map((letter) => letter.value).join('') : input) }}>
                  {mode === 'listen' ? <button type="button" className="qb-action qb-primary qb-fs-listen" data-shortcut="speak" title={`다시 듣기 (${SPEAK_KEY})`} aria-keyshortcuts={SPEAK_KEY} onClick={() => speakCard(current, notify)}><Volume2 size={20} /> 다시 듣기</button> : (() => {
                    const face = promptFace(current, present)
                    return <>
                      <span className="qb-fs-face-label">{face.label}</span>
                      <CardImage value={face.image} alt="문제 이미지" />
                      <FaceText face={face} as="h3" reveal={Boolean(draftAnswer)} />
                    </>
                  })()}
                  {mode === 'multiple' ? <div className="qb-study-choices" data-paired={draftAnswer && !draftAnswer.correct ? '' : undefined}>
                    {choices.map(({text: choice, pair}, shortcut) => {
                      const state = !draftAnswer ? undefined : normalize(choice) === normalize(draftAnswer.expected) ? 'right' : draftAnswer.value === choice ? 'wrong' : 'dim'
                      // A missed card shows what each wrong choice means; the right one is the card itself.
                      const showPair = Boolean(pair) && draftAnswer && !draftAnswer.correct && state !== 'right'
                      return <button key={choice} type="button" className="qb-action" data-state={state} aria-keyshortcuts={String(shortcut + 1)} aria-pressed={draftAnswer?.value === choice} onClick={() => submitAnswer(choice)} disabled={!!draftAnswer || busy}>
                        <kbd aria-hidden="true">{shortcut + 1}</kbd><span>{choice}</span>
                        {showPair && <small className="qb-study-choice-pair"><span className="qb-visually-hidden">짝: </span>{pair}</small>}
                        {state === 'right' && <Check size={17} aria-label="정답" />}{state === 'wrong' && <X size={17} aria-label="오답" />}
                      </button>
                    })}
                  </div> : mode === 'spell' ? <>
                    <div className="qb-spell-answer" aria-live="polite">{picked.length ? picked.map((letter) => <span key={letter.position}>{letter.value === ' ' ? ' ' : letter.value}</span>) : <small>글자를 차례대로 선택하세요</small>}</div>
                    <div className="qb-spell-letters">
                      {letters.map((letter) => <button key={letter.position} type="button" disabled={!!draftAnswer || busy || picked.includes(letter)} className="qb-action" onClick={() => setPicked([...picked, letter])}>{letter.value === ' ' ? '␣' : letter.value}</button>)}
                      {!draftAnswer && <button type="button" className="qb-action qb-spell-erase" aria-label="마지막 글자 지우기" disabled={!picked.length || busy} onClick={() => setPicked(picked.slice(0, -1))}><CornerUpLeft size={15} /> 지우기</button>}
                    </div>
                    {!draftAnswer && <button type="submit" className="qb-action qb-primary" disabled={!picked.length || busy}>채점</button>}
                  </> : <>
                    <label className="qb-visually-hidden" htmlFor={answerId}>답안 입력</label>
                    <input id={answerId} ref={answerField} key={current.id + ':' + index} className="qb-input" autoComplete="off" autoCapitalize="off" spellCheck="false" placeholder={mode === 'listen' ? '들은 단어를 입력하세요' : '답을 입력하세요'} value={input} onChange={(event) => setInput(event.target.value)} disabled={!!draftAnswer || busy} data-state={draftAnswer ? (draftAnswer.correct ? 'right' : 'wrong') : undefined} />
                    {!draftAnswer && <button type="submit" className="qb-action qb-primary" disabled={!input.trim() || busy}>{mode === 'test' ? '답안 제출' : '채점'}</button>}
                  </>}
                  {!draftAnswer && <KeyHint mode={mode} star={Boolean(personalApi)} onOpen={openKeys} />}
                  {draftAnswer && <div className="qb-study-feedback" data-correct={draftAnswer.correct} aria-live="polite">
                    <div className="qb-fs-feedback-text">
                      <p>{draftAnswer.correct ? <><Check size={16} /> 정답입니다.{mode !== 'multiple' && normalize(draftAnswer.value) !== normalize(draftAnswer.expected) && <span className="qb-fs-exact"> 카드 표기 · {draftAnswer.expected}</span>}</> : <><X size={16} /> 정답 · {draftAnswer.expected}</>}</p>
                      {!draftAnswer.correct && mode !== 'multiple' && draftAnswer.pair && <small className="qb-fs-typed-pair">내 답 <b>{draftAnswer.value.trim()}</b> = {draftAnswer.pair}</small>}
                    </div>
                    <button type="button" ref={nextAnswer} className="qb-action qb-primary" data-auto={autoAdvancePending || undefined}
                      style={{'--qb-fs-auto-delay': AUTO_ADVANCE_MS + 'ms'}} onClick={() => confirmCard(draftAnswer.correct ? 'good' : 'again')} disabled={busy}>
                      {!draftAnswer.correct && preferences.retry && (answersByCard.get(current.id)?.length ?? 0) < 2 ? '나중에 다시' : index + 1 === queue.length ? '결과 보기' : '다음 카드'} <ArrowRight size={15} />
                    </button>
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
