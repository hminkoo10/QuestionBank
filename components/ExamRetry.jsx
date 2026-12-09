"use client";

import {useEffect, useEffectEvent, useRef, useState, useSyncExternalStore} from "react";
import {ArrowLeft, ArrowRight, Check, CircleCheck, CircleX, Eye, ListRestart, RotateCcw, Trophy, X} from "lucide-react";
import ExamPdfViewer from "./ExamPdfViewer.jsx";
import {AskAiButton} from "./AiAssistant.jsx";
import {NoteToolbar, PassageToolsContext} from "./ReadingPassage.jsx";
import {clearNotes} from "./attemptWorkspace.js";
import {attemptShortcut, isTypingTarget} from "./examShortcuts.js";
import {BASE_READING_SIZE, createPassageTools} from "./passageInk.js";
import {AnswerText, ChoiceLegend, KeyText, ExamText, NUMBERS, QuestionBody, TYPES, choiceLayout, choiceText, examPdfUrl, passageInstruction, questionNumber, repeatedInlinePassageId} from "./examPresentation";

// 오답 다시 풀기: a practice loop over the questions missed in a submitted attempt whose results
// are visible. It runs entirely in the browser with the answer key the review already holds, so it
// never changes the recorded score. Wrong answers come back at the end of each round until every
// question is right or the student stops; progress survives a reload in sessionStorage.
// The paper takes notes as on the exam screen (pen, highlighter, eraser, memo, the same keys).
// They are kept apart from the exam's own notes, which the teacher sees, and last one round: a
// question that comes back in the next round starts on a clean sheet.

const choiceTypes = ["single", "multiple"];
const storageKey = attemptId => `qb:exam-retry:${attemptId}`;

// Matches the server's short-answer grading (NFKC, collapsed spaces, case-insensitive).
const normalized = value => String(value).normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const answered = answer => Array.isArray(answer) ? answer.length > 0 : Boolean(answer?.trim());

// Objective questions with an answer key are checked here; essays, code and questions without a key are self-marked.
function autoChecked(question) {
  return (choiceTypes.includes(question.type) || question.type === "short") && question.correct?.length > 0;
}

function isCorrect(question, answer) {
  if (choiceTypes.includes(question.type)) {
    if (question.type === "single") return Array.isArray(answer) && answer.length === 1 && question.correct.includes(answer[0]);
    return Array.isArray(answer) && answer.length === question.correct.length && answer.every(index => question.correct.includes(index));
  }
  return typeof answer === "string" && question.correct.some(expected => normalized(answer) === normalized(expected));
}

// Names this run of 오답 다시 풀기, so 처음부터 다시 starts with no notes from the last one.
const runName = () => Math.random().toString(36).slice(2, 10) || "run";

function freshState(questions) {
  return {queue: questions.map(question => question.id), next: [], round: 1, stats: {}, answer: null, verdict: null, done: false, stopped: false, roundStart: false, run: runName()};
}

// The notes of one round of one run, in the browser's storage beside the exam's notes.
const notesName = (attemptId, state) => `retry-${attemptId}-${state.run}-r${state.round}`;

// Clears this attempt's retry notes but `keep`'s: earlier rounds and runs, or all of them.
function clearRetryNotes(attemptId, keep = null) {
  try {
    const name = new RegExp(`retry-${attemptId}-[a-z0-9]+-r\\d+`);
    const stale = new Set();
    for (let index = 0; index < localStorage.length; index++) {
      const found = name.exec(localStorage.key(index) ?? "")?.[0];
      if (found && found !== keep) stale.add(found);
    }
    for (const notes of stale) clearNotes(localStorage, notes);
  } catch {
    // Without browser storage the notes were never kept.
  }
}

function readSaved(attemptId, questions) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey(attemptId)));
    const ids = new Set(questions.map(question => question.id));
    // A finished round starts over; a paused one resumes on its current question.
    if (!saved || saved.done || !Array.isArray(saved.queue) || !saved.queue.length || !Array.isArray(saved.next) ||
        !saved.stats || typeof saved.stats !== "object" || ![...saved.queue, ...saved.next].every(id => ids.has(id))) return null;
    return {...saved, run: /^[a-z0-9]+$/.test(saved.run ?? "") ? saved.run : runName(), stopped: false};
  } catch {
    return null;
  }
}

function writeSaved(attemptId, state) {
  try {
    if (state) sessionStorage.setItem(storageKey(attemptId), JSON.stringify(state));
    else sessionStorage.removeItem(storageKey(attemptId));
  } catch {
    // Progress still lives for this visit when browser storage is unavailable.
  }
}

// Unfinished progress for the review's launch button: how many missed questions are still unsolved.
function savedRemaining(attemptId, questions) {
  const saved = readSaved(attemptId, questions);
  if (!saved || !Object.keys(saved.stats).length) return null;
  return questions.filter(question => !saved.stats[question.id]?.solved).length;
}

export function RetryLauncher({attempt, questions, onStart, primary = true}) {
  const [remaining] = useState(() => savedRemaining(attempt.id, questions));
  return <button type="button" className={`qb-exam-button${primary ? " qb-exam-primary" : ""}`} onClick={onStart}>
    <ListRestart size={16} /> {remaining ? `오답 이어 풀기 · ${remaining}문항 남음` : `오답 다시 풀기 · ${questions.length}문항`}
  </button>;
}

// For practice exams: start a fresh attempt from the result screen.
export function PracticeRestartButton({onRestart}) {
  return <button type="button" className="qb-exam-button" onClick={onRestart}><RotateCcw size={15} /> 새로 다시 풀기</button>;
}

function RetryChoices({question, answer, setAnswer, verdict, pdf}) {
  const multiple = question.type === "multiple";
  const {marksOnly, columns} = choiceLayout(question, pdf);
  const showKey = Boolean(verdict) && question.correct?.length > 0;
  const toggle = index => setAnswer(multiple ? answer?.includes(index) ? answer.filter(value => value !== index) : [...(answer ?? []), index].sort((a, b) => a - b) : [index]);
  return <fieldset className={"qb-exam-attempt-choices qb-exam-retry-choices" + (marksOnly ? " qb-exam-attempt-choices-inline" : "")} data-columns={marksOnly ? undefined : columns} disabled={Boolean(verdict)}>
    <ChoiceLegend question={question} marksOnly={marksOnly} />
    {question.choices.map((_, index) => {
      const text = choiceText(question, index, pdf);
      const picked = Boolean(answer?.includes(index));
      const key = showKey && question.correct.includes(index);
      const classes = [picked && "qb-exam-choice-selected", key && "qb-exam-choice-correct", showKey && picked && !key && "qb-exam-choice-wrong"].filter(Boolean).join(" ");
      return <label key={index} className={classes || undefined}>
        <input
          aria-label={text ? `${index + 1}번 ${text}` : `${index + 1}번`}
          type={multiple ? "checkbox" : "radio"}
          checked={picked}
          name={multiple ? undefined : `retry-${question.id}`}
          onChange={() => toggle(index)}
        />
        <span className="qb-exam-choice-mark" aria-hidden="true">{NUMBERS[index] ?? index + 1}</span>{text && <ExamText>{text}</ExamText>}
        {key && <Check size={15} className="qb-exam-choice-key" aria-label="정답" />}
        {showKey && picked && !key && <X size={15} className="qb-exam-choice-key" aria-label="고른 오답" />}
      </label>;
    })}
  </fieldset>;
}

function RetryAnswer({question, answer, setAnswer, verdict, pdf, inputRef}) {
  if (choiceTypes.includes(question.type)) return <RetryChoices question={question} answer={answer} setAnswer={setAnswer} verdict={verdict} pdf={pdf} />;
  const state = verdict === "correct" ? " qb-exam-retry-input-correct" : verdict === "wrong" ? " qb-exam-retry-input-wrong" : "";
  if (question.type === "short") {
    return <label className={"qb-exam-field" + state}>답안
      <input ref={inputRef} autoComplete="off" placeholder="답을 입력하고 Enter" value={answer ?? ""} readOnly={Boolean(verdict)} onChange={event => setAnswer(event.target.value)} />
    </label>;
  }
  return <label className="qb-exam-field">{question.type === "code" ? "코드로 다시 써 보기 (선택)" : "답을 다시 써 보기 (선택)"}
    <textarea ref={inputRef} className={question.type === "code" ? "qb-exam-code-input" : undefined} spellCheck={question.type === "code" ? "false" : undefined}
      rows={question.type === "code" ? 9 : 6} placeholder="써 본 뒤 Ctrl+Enter로 모범 답안을 확인하세요" value={answer ?? ""} readOnly={Boolean(verdict)} onChange={event => setAnswer(event.target.value)} />
  </label>;
}

function Feedback({question, attempt, answer, verdict, auto, feedbackRef}) {
  const essay = question.type === "essay";
  const title = verdict === "correct" ? "정답입니다" : verdict === "wrong" ? "아직 틀렸어요" : "모범 답안과 비교해 보세요";
  const Icon = verdict === "correct" ? CircleCheck : verdict === "wrong" ? CircleX : Eye;
  const feedback = attempt.grades?.[question.id]?.feedback;
  return <section className={`qb-exam-retry-feedback qb-exam-retry-${verdict} qb-reveal`} aria-labelledby={`retry-feedback-${question.id}`}>
    <h4 id={`retry-feedback-${question.id}`} tabIndex={-1} ref={feedbackRef}><Icon size={19} aria-hidden="true" /> {title}</h4>
    {verdict === "wrong" && <p>이 문항은 이번 라운드가 끝나면 다시 나와요.</p>}
    <dl>
      {(!auto || verdict === "wrong") && <div><dt>내 답</dt><dd><AnswerText question={question} answer={answer} /></dd></div>}
      {question.correct?.length > 0 && <div><dt>정답</dt><dd><KeyText question={question} /></dd></div>}
      {question.explanation ? <div><dt>{essay ? "모범 답안" : "해설"}</dt><dd><ExamText>{question.explanation}</ExamText></dd></div>
        : !auto && !question.correct?.length && <div><dt>모범 답안</dt><dd className="qb-exam-muted">등록된 모범 답안이 없습니다. 선생님 피드백이나 해설지를 참고하세요.</dd></div>}
      {feedback && <div><dt>선생님 피드백</dt><dd><ExamText>{feedback}</ExamText></dd></div>}
      <div><dt>시험 때 답</dt><dd><AnswerText question={question} answer={attempt.answers?.[question.id]} /></dd></div>
    </dl>
    <AskAiButton questionId={question.id} />
  </section>;
}

function Summary({questions, exam, state, onResume, onRestart, onFinish, finishRef}) {
  const tries = Object.values(state.stats).reduce((sum, item) => sum + item.tries, 0);
  const solved = questions.filter(question => state.stats[question.id]?.solved).length;
  const firstTry = questions.filter(question => state.stats[question.id]?.firstTry).length;
  const hard = questions.filter(question => (state.stats[question.id]?.tries ?? 0) > 1 || (state.stats[question.id] && !state.stats[question.id].solved));
  const complete = state.done;
  return <section className="qb-exam-panel qb-exam-retry-summary qb-reveal" aria-labelledby="qb-exam-retry-summary-title">
    <div className={`qb-exam-retry-medal${complete ? "" : " qb-exam-retry-medal-paused"}`} aria-hidden="true">{complete ? <Trophy size={26} /> : <ListRestart size={24} />}</div>
    <h3 id="qb-exam-retry-summary-title">{complete ? `오답 ${questions.length}문항을 모두 맞혔어요` : `${questions.length}문항 중 ${solved}문항을 맞혔어요`}</h3>
    <p className="qb-exam-muted">{complete ? `${state.round}라운드, 모두 ${tries}번 풀었어요.` : "남은 문항은 언제든 이어서 풀 수 있어요."} 오답 다시 풀기는 기록된 점수를 바꾸지 않아요.</p>
    <dl className="qb-exam-stats">
      <div className="qb-exam-stat"><dt>한 번에 맞힘</dt><dd>{firstTry}문항</dd></div>
      <div className="qb-exam-stat"><dt>다시 틀렸던 문항</dt><dd>{hard.length}문항</dd></div>
      <div className="qb-exam-stat"><dt>푼 횟수</dt><dd>{tries}번</dd></div>
    </dl>
    {hard.length > 0 && <div className="qb-exam-retry-hard">
      <h4>다시 볼 문항</h4>
      <ul>{hard.map(question => {
        const stat = state.stats[question.id];
        const index = exam.questions.findIndex(item => item.id === question.id);
        return <li key={question.id}><strong>문항 {questionNumber(question, index)}</strong><span>{stat.solved ? `${stat.tries}번 만에 맞힘` : `${stat.tries}번 시도 · 아직 못 맞힘`}</span></li>;
      })}</ul>
    </div>}
    <div className="qb-exam-inline-actions">
      {!complete && <button type="button" className="qb-exam-button" onClick={onResume}><ArrowRight size={15} /> 이어서 풀기</button>}
      <button type="button" className="qb-exam-button" onClick={onRestart}><RotateCcw size={15} /> 처음부터 다시</button>
      <button type="button" ref={finishRef} className="qb-exam-button qb-exam-primary" onClick={onFinish}>결과로 돌아가기</button>
    </div>
  </section>;
}

export default function ExamRetry({exam, attempt, questions, endpoint, onExit}) {
  const [state, setState] = useState(() => readSaved(attempt.id, questions) ?? freshState(questions));
  const [hint, setHint] = useState("");
  const heading = useRef(null);
  const input = useRef(null);
  const continueButton = useRef(null);
  const feedbackHeading = useRef(null);
  const finishButton = useRef(null);
  const bar = useRef(null);
  const pdfNotes = useRef(null);
  const [passageTools] = useState(createPassageTools);
  const readingSize = useSyncExternalStore(passageTools.subscribe, passageTools.size, passageTools.size);
  const pdf = exam.format === "pdf";
  const question = state.done || state.stopped ? null : questions.find(item => item.id === state.queue[0]);
  const auto = question ? autoChecked(question) : false;
  const solved = questions.filter(item => state.stats[item.id]?.solved).length;
  const position = question ? exam.questions.findIndex(item => item.id === question.id) : -1;
  const notes = notesName(attempt.id, state);

  useEffect(() => {
    writeSaved(attempt.id, state);
  }, [attempt.id, state]);

  // A new round or run leaves the last one's notes behind; a finished run, all of them.
  useEffect(() => {
    clearRetryNotes(attempt.id, state.done ? null : notes);
  }, [attempt.id, notes, state.done]);

  // The note tools stick under the bar, whose height changes with the screen width.
  useEffect(() => {
    const node = bar.current;
    if (!node) return;
    const root = node.parentElement;
    const observer = new ResizeObserver(() => root.style.setProperty("--qb-attempt-bar", `${node.offsetHeight}px`));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Focus mode, as while answering: the app chrome steps aside.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.qbFocus = "retry";
    window.scrollTo(0, 0);
    return () => {
      delete root.dataset.qbFocus;
    };
  }, []);

  // A question appears once per round, so its id and the round name each showing of it.
  const questionKey = question ? `${question.id}:${state.round}` : "";
  useEffect(() => {
    if (!questionKey) return;
    setHint("");
    if (input.current && !state.verdict) input.current.focus({preventScroll: true});
    else heading.current?.focus({preventScroll: true});
    // Only a new question (or a new round of it) moves focus, not each keystroke.
  }, [questionKey]);

  useEffect(() => {
    if (state.verdict === "correct" || state.verdict === "wrong") continueButton.current?.focus({preventScroll: true});
    else if (state.verdict === "reveal") feedbackHeading.current?.focus({preventScroll: true});
  }, [state.verdict]);

  useEffect(() => {
    if (state.done || state.stopped) finishButton.current?.focus({preventScroll: true});
  }, [state.done, state.stopped]);

  function setAnswer(answer) {
    setState(current => current.verdict ? current : {...current, answer});
    setHint("");
  }

  function record(current, id, correct) {
    const previous = current.stats[id];
    return {...current.stats, [id]: {tries: (previous?.tries ?? 0) + 1, firstTry: previous ? previous.firstTry : correct, solved: correct}};
  }

  // Moves past the current question; a wrong one waits at the end of the round.
  function advanced(current, correct) {
    const [id, ...rest] = current.queue;
    const next = correct ? current.next : [...current.next, id];
    const base = {...current, answer: null, verdict: null, roundStart: false};
    if (rest.length) return {...base, queue: rest, next};
    if (next.length) return {...base, queue: next, next: [], round: current.round + 1, roundStart: true};
    return {...base, queue: [], next: [], done: true};
  }

  function check() {
    if (!question || state.verdict) return;
    if (!auto) {
      setState(current => ({...current, verdict: "reveal"}));
      return;
    }
    if (!answered(state.answer)) {
      setHint(choiceTypes.includes(question.type) ? "번호를 고른 뒤 확인하세요." : "답을 입력한 뒤 확인하세요.");
      return;
    }
    const correct = isCorrect(question, state.answer);
    setState(current => ({...current, verdict: correct ? "correct" : "wrong", stats: record(current, question.id, correct)}));
  }

  function giveUp() {
    if (!question || state.verdict) return;
    setState(current => ({...current, verdict: "wrong", stats: record(current, question.id, false)}));
  }

  function proceed() {
    if (state.verdict !== "correct" && state.verdict !== "wrong") return;
    setState(current => advanced(current, current.verdict === "correct"));
    window.scrollTo({top: 0});
  }

  function mark(correct) {
    if (!question || state.verdict !== "reveal") return;
    setState(current => advanced({...current, stats: record(current, question.id, correct)}, correct));
    window.scrollTo({top: 0});
  }

  function toggleChoice(index) {
    if (!question || state.verdict || index >= question.choices.length) return;
    const previous = state.answer ?? [];
    setAnswer(question.type === "multiple" ? previous.includes(index) ? previous.filter(value => value !== index) : [...previous, index].sort((a, b) => a - b) : [index]);
  }

  function restart() {
    setState(freshState(questions));
    window.scrollTo({top: 0});
  }

  function finish() {
    writeSaved(attempt.id, null);
    clearRetryNotes(attempt.id);
    onExit();
  }

  // Note tools, as on the exam screen: the PDF viewer's on a PDF exam, otherwise the paper's.
  function noteAction(action) {
    if (pdf) {
      const notes = pdfNotes.current;
      if (!notes) return false;
      if (action.type === "highlight") return notes.tool("highlight", true);
      if (action.type === "tool") return notes.tool(action.tool === "select" ? "pan" : action.tool, action.toggle);
      return notes[action.type]();
    }
    if (!passageTools.surfaces()) return false;
    if (action.type === "highlight") return passageTools.markSelection() || passageTools.toggleTool("highlight");
    if (action.type === "tool") return action.toggle ? passageTools.toggleTool(action.tool) : passageTools.setTool(action.tool);
    return passageTools[action.type]();
  }

  const keyboard = useEffectEvent(event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const target = event.target instanceof Element ? event.target : document.body;
    if (target.closest(".qb-exam-pdf-view, dialog[open], .qb-ai-panel")) return;
    const action = attemptShortcut(event);
    const repeatable = action?.type === "undo" || action?.type === "redo";
    if (event.repeat && !repeatable) return;
    if (event.key === "Escape") {
      event.preventDefault();
      // Escape puts the pen down first, as on the exam screen, and then leaves.
      if (noteAction({type: "tool", tool: "select"})) return;
      if (state.done) finish();
      else onExit();
      return;
    }
    if (action && (repeatable || action.type === "highlight" || action.type === "tool")) {
      if (!isTypingTarget(target) && noteAction(action)) event.preventDefault();
      return;
    }
    if (event.altKey || state.done || state.stopped) return;
    if (event.key === "Enter") {
      if (target.closest("button, a, summary, select")) return;
      const inTextarea = Boolean(target.closest("textarea"));
      if ((inTextarea && !(event.ctrlKey || event.metaKey)) || (!inTextarea && (event.ctrlKey || event.metaKey))) return;
      event.preventDefault();
      if (!state.verdict) check();
      else proceed();
      return;
    }
    if (event.ctrlKey || event.metaKey || target.closest("textarea, input:not([type=radio]):not([type=checkbox]), select, [contenteditable]")) return;
    if (!/^[1-9]$/.test(event.key)) return;
    const number = Number(event.key);
    if (state.verdict === "reveal") {
      if (number === 1 || number === 2) {
        event.preventDefault();
        mark(number === 1);
      }
    } else if (!state.verdict && question && choiceTypes.includes(question.type) && number <= question.choices.length) {
      event.preventDefault();
      toggleChoice(number - 1);
    }
  });

  useEffect(() => {
    const listener = event => keyboard(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const header = <header className="qb-exam-page-heading qb-exam-attempt-bar qb-exam-retry-bar" ref={bar}>
    <div>
      <button type="button" className="qb-exam-back" onClick={state.done ? finish : onExit} aria-keyshortcuts="Escape"><ArrowLeft size={16} /> 응시 결과</button>
      <h2>오답 다시 풀기</h2>
      <p>{exam.title} · 점수에는 반영되지 않아요</p>
    </div>
    <div className="qb-exam-attempt-header-actions">
      <span className="qb-exam-retry-count" aria-live="polite"><strong>{solved}</strong>/{questions.length} 해결</span>
      {!state.done && !state.stopped && Object.keys(state.stats).length > 0 && <button type="button" className="qb-exam-button" onClick={() => setState(current => ({...current, stopped: true}))}>그만하기</button>}
    </div>
  </header>;
  const progress = <div className="qb-exam-retry-progress" role="progressbar" aria-label="오답 해결" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={solved}>
    <span style={{"--qb-rate": questions.length ? solved / questions.length : 0}} />
  </div>;

  if (!question) {
    return <div className="qb-exam-workspace qb-exam-retry">
      {header}
      {progress}
      <Summary questions={questions} exam={exam} state={state} finishRef={finishButton}
        onResume={() => setState(current => ({...current, stopped: false}))} onRestart={restart} onFinish={finish} />
    </div>;
  }

  const verdictDone = state.verdict === "correct" || state.verdict === "wrong";
  const roundEnds = state.queue.length === 1;
  const continueLabel = !roundEnds ? "다음" : state.verdict === "correct" && !state.next.length ? "결과 정리" : "다음 라운드";
  const printed = !pdf && Boolean(question.prompt?.trim());
  const answerPart = <>
    <fieldset className="qb-exam-answer-field">
      <RetryAnswer question={question} answer={state.answer} setAnswer={setAnswer} verdict={state.verdict} pdf={pdf} inputRef={input} />
    </fieldset>
    {hint && <p className="qb-exam-retry-hint" role="alert">{hint}</p>}
    {state.verdict && <Feedback question={question} attempt={attempt} answer={state.answer} verdict={state.verdict} auto={auto} feedbackRef={feedbackHeading} />}
  </>;
  const paper = <section className={`qb-exam-panel qb-exam-attempt-paper qb-exam-retry-paper${pdf ? "" : " qb-exam-sheet"}`}>
    {state.roundStart && <p className="qb-exam-retry-round qb-reveal" role="status"><RotateCcw size={15} aria-hidden="true" /> {state.round}라운드 · 다시 틀린 {state.queue.length}문항을 한 번 더 풀어요.</p>}
    <div className="qb-exam-subhead qb-exam-sheet-head">
      <h3 tabIndex={-1} ref={heading}>문항 {questionNumber(question, position)}</h3>
      {!pdf && <p className="qb-exam-sheet-area" aria-hidden="true">{exam.subjectLabel || exam.subject} 영역</p>}
      <span className="qb-exam-tag">{state.round > 1 ? `${state.round}라운드 · ` : ""}{TYPES[question.type]}{printed ? "" : ` · ${question.points}점`}</span>
    </div>
    {/* As on the exam screen, the text size scales the whole question so notes stay on their words. */}
    <div className="qb-exam-question-body qb-exam-sheet-body" key={questionKey} data-question-id={question.id}
      style={pdf ? undefined : {"--qb-reading-size": `${readingSize}px`, "--qb-scale": readingSize / BASE_READING_SIZE}}>
      {pdf ? <>
        <p className="qb-exam-muted">왼쪽 문제지의 {questionNumber(question, position)}번 문항을 다시 풀어 보세요.</p>
        {answerPart}
      </> : <>
        <NoteToolbar key={question.id} memoKey={`qb:exam-memo:${notes}:${question.id}`} />
        <QuestionBody question={question} passage={exam.passages?.find(passage => passage.id === question.passageId)}
          inlinePassageId={repeatedInlinePassageId(exam.questions, question)} annotationKey={notes}
          number={questionNumber(question, position)} instruction={passageInstruction(exam.questions, question.passageId)}>
          {answerPart}
        </QuestionBody>
      </>}
    </div>
    <div className="qb-exam-attempt-nav qb-exam-retry-actions">
      {!state.verdict && <>
        {auto ? <button type="button" className="qb-exam-button" onClick={giveUp}>모르겠어요</button> : <span />}
        <button type="button" className="qb-exam-button qb-exam-primary" onClick={check} aria-keyshortcuts={auto ? "Enter" : "Control+Enter Enter"}>
          {auto ? <><Check size={16} /> 확인</> : <><Eye size={16} /> 모범 답안 보기</>}
        </button>
      </>}
      {state.verdict === "reveal" && <div className="qb-exam-retry-selfmark" role="group" aria-label="스스로 채점">
        <span>내 답이 맞았나요?</span>
        <button type="button" className="qb-exam-button qb-exam-retry-again" onClick={() => mark(false)} aria-keyshortcuts="2"><RotateCcw size={15} /> 다시 볼래요 <kbd>2</kbd></button>
        <button type="button" className="qb-exam-button qb-exam-primary" onClick={() => mark(true)} aria-keyshortcuts="1"><Check size={15} /> 맞음 <kbd>1</kbd></button>
      </div>}
      {verdictDone && <>
        <span />
        <button type="button" ref={continueButton} className="qb-exam-button qb-exam-primary" onClick={proceed}>{continueLabel} <ArrowRight size={16} /></button>
      </>}
    </div>
    <p className="qb-exam-retry-keys">{choiceTypes.includes(question.type) && <><kbd>1</kbd>–<kbd>9</kbd> 보기 선택 · </>}<kbd>Enter</kbd> 확인·다음{!auto && <> · 모범 답안 후 <kbd>1</kbd> 맞음 <kbd>2</kbd> 다시</>} · <kbd>P</kbd> 펜 · <kbd>H</kbd> 형광펜 · <kbd>E</kbd> 지우개 · <kbd>Esc</kbd> 필기 끄기·나가기</p>
  </section>;

  return <PassageToolsContext value={passageTools}><div className={`qb-exam-workspace qb-exam-retry${pdf ? " qb-exam-retry-pdf" : ""}`}>
    {header}
    {progress}
    {pdf ? <div className="qb-exam-attempt-layout qb-exam-pdf-layout">
      <ExamPdfViewer url={examPdfUrl(endpoint, "question", attempt.id)} requestedPage={question.page} jumpKey={question.id} annotationKey={notes} controlRef={pdfNotes} />
      <div className="qb-exam-pdf-responses">{paper}</div>
    </div> : paper}
  </div></PassageToolsContext>;
}
