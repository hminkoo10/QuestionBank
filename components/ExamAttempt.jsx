"use client";

import {useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore} from "react";
import {ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, CircleCheck, CircleX, ClipboardList, Clock3, Columns2, Eye, Flag, ListRestart, Maximize, Minimize, RotateCcw, Rows2, Save, X} from "lucide-react";
import {useUnsavedWarning} from "./workspaceNavigation.js";
import ExamPdfViewer from "./ExamPdfViewer.jsx";
import ExamAiGradingStatus from "./ExamAiGradingStatus.jsx";
import {NoteToolbar, PassageToolsContext, readReviewedInk} from "./ReadingPassage.jsx";
import {BASE_READING_SIZE, createPassageTools} from "./passageInk.js";
import {attemptShortcut, isTypingTarget} from "./examShortcuts.js";
import {AnswerText, ChoiceLegend, KeyText, CountUp, ExamText, NUMBERS, PdfLinks, QuestionBody, TYPES, choiceLayout, choiceText, examPdfUrl, method, passageInstruction, questionNumber, repeatedInlinePassageId} from "./examPresentation";
import ExamRetry, {PracticeRestartButton, RetryLauncher} from "./ExamRetry.jsx";
import {AiAssistantProvider, AskAiButton, useAiAssistant} from "./AiAssistant.jsx";
import {clearNotes, collectNotes, flagsKey, markSynced, restoreWorkspace, workspaceText} from "./attemptWorkspace.js";
import {useFullscreen, useMedia} from "./useMedia.js";
import {allowsOneByOne} from "../lib/exam-modes.js";
import {hasReportedScore, hasPendingGrading, useGradePolling} from "./examGrading.js";

const hasAnswer = answer => Array.isArray(answer) ? answer.length > 0 : Boolean(answer?.trim());

// Choices laid out as on a test paper: the circled number, then the text; picking one fills its number.
function ChoiceInput({question, answer, setAnswer, pdf, checked}) {
  const multiple = question.type === "multiple";
  const {marksOnly, columns} = choiceLayout(question, pdf);
  const showKey = checked && question.correct?.length > 0;
  return <fieldset className={"qb-exam-attempt-choices" + (marksOnly ? " qb-exam-attempt-choices-inline" : "") + (checked ? " qb-exam-retry-choices" : "")} data-columns={marksOnly ? undefined : columns} disabled={checked}>
    <ChoiceLegend question={question} marksOnly={marksOnly} />
    {question.choices.map((_, index) => {
      const text = choiceText(question, index, pdf);
      const picked = Boolean(answer?.includes(index));
      const key = showKey && question.correct.includes(index);
      const classes = [picked && "qb-exam-choice-selected", key && "qb-exam-choice-correct", showKey && picked && !key && "qb-exam-choice-wrong"].filter(Boolean).join(" ");
      return <label key={index} className={classes}>
        <input
          aria-label={text ? `${index + 1}번 ${text}` : `${index + 1}번`}
          type={multiple ? "checkbox" : "radio"}
          checked={Boolean(answer?.includes(index))}
          name={multiple ? undefined : `answer-${question.id}`}
          onChange={() => setAnswer(multiple ? answer?.includes(index) ? answer.filter(value => value !== index) : [...(answer ?? []), index].sort((a, b) => a - b) : [index])}
        />
        <span className="qb-exam-choice-mark" aria-hidden="true">{NUMBERS[index] ?? index + 1}</span>{text && <ExamText>{text}</ExamText>}
        {key && <Check size={15} className="qb-exam-choice-key" aria-label="정답" />}
        {showKey && picked && !key && <X size={15} className="qb-exam-choice-key" aria-label="고른 오답" />}
      </label>;
    })}
  </fieldset>;
}

function AnswerInput({question, answer, setAnswer, pdf, checked, grade}) {
  if (["single", "multiple"].includes(question.type)) return <ChoiceInput question={question} answer={answer} setAnswer={setAnswer} pdf={pdf} checked={checked} />;
  const verdict = checked && Number.isFinite(grade?.score) ? (grade.score >= question.points ? " qb-exam-retry-input-correct" : " qb-exam-retry-input-wrong") : "";
  if (question.type === "short") return <label className={"qb-exam-field" + verdict}>답안<input autoComplete="off" placeholder="답을 입력하세요" value={answer ?? ""} readOnly={checked} onChange={e => setAnswer(e.target.value)} /></label>;
  if (question.type === "code") return <label className="qb-exam-field">{pdf ? "코드 답안" : "JavaScript 답안"}
    <textarea className="qb-exam-code-input" spellCheck="false" rows="12" placeholder={pdf ? "원본 문항의 언어로 코드를 입력하세요." : "function solve(input) {\n  \n}"} value={answer ?? ""} readOnly={checked} onChange={e => setAnswer(e.target.value)} />
  </label>;
  return <label className="qb-exam-field">서술형 답안<textarea rows="9" placeholder="답과 풀이를 작성하세요" value={answer ?? ""} readOnly={checked} onChange={e => setAnswer(e.target.value)} /></label>;
}

// 한 문제씩 풀기: what a checked question shows under its answer.
function CheckFeedback({question, answer, grade, headingRef, aiGrading, aiDeferred}) {
  const verdict = !Number.isFinite(grade?.score) ? "reveal" : grade.score >= question.points ? "correct" : "wrong";
  const aiGrade = grade?.ai === true && verdict !== "reveal";
  const title = aiGrade ? `서술형 점수 · ${grade.score} / ${question.points}점`
    : verdict === "correct" ? "정답입니다"
    : verdict === "reveal" ? "모범 답안과 비교해 보세요"
      : grade.score > 0 ? `부분 점수 · ${grade.score} / ${question.points}점`
        : hasAnswer(answer) ? "틀렸어요" : "답하지 않았어요";
  const Icon = verdict === "correct" ? CircleCheck : verdict === "wrong" ? CircleX : Eye;
  return <section className={`qb-exam-retry-feedback qb-exam-retry-${verdict} qb-exam-check-feedback qb-reveal`} aria-labelledby={`check-${question.id}`}>
    <h4 id={`check-${question.id}`} tabIndex={-1} ref={headingRef}><Icon size={19} aria-hidden="true" /> {title}{aiGrade && <span className="qb-exam-tag qb-exam-ai-tag">AI 채점</span>}</h4>
    {verdict === "reveal" && <p>{aiDeferred ? "답안은 저장됐어요. 최종 제출 뒤 AI 채점을 다시 시도해요. 선생님도 답안을 검토할 수 있어요."
      : aiGrading ? "최종 제출 뒤 이 답안의 AI 채점을 시도해요."
        : "이 문항은 제출한 뒤 선생님이 채점해요."}</p>}
    <dl>
      {verdict !== "correct" && <div><dt>내 답</dt><dd><AnswerText question={question} answer={answer} /></dd></div>}
      {question.correct?.length > 0 && <div><dt>정답</dt><dd><KeyText question={question} /></dd></div>}
      {grade?.feedback && <div><dt>{aiGrade ? "AI 피드백" : "채점"}</dt><dd><ExamText>{grade.feedback}</ExamText></dd></div>}
      <ExplanationRow question={question} label={question.type === "essay" ? "모범 답안" : "해설"} />
    </dl>
  </section>;
}

function elapsedText(seconds) {
  const padded = n => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  return h ? `${padded(h)}:${padded(m)}:${padded(s)}` : `${padded(m)}:${padded(s)}`;
}

const Keys = ({keys}) => keys.map((key, index) => <span key={index}>{index > 0 && " + "}<kbd>{key}</kbd></span>);
const oneByOneEnterKeys = "Enter Control+Enter Meta+Enter";
const nextControlSelector = "button, a, summary, select, input[type=file], [role=button], [role=link], [role=tab], [role=menuitem], [role=combobox]";

// Keys shown in the attempt's shortcut list, with the note tools every question has.
function shortcutRows(pdf, oneByOne) {
  const outsidePdf = pdf ? " (PDF 화면 밖에서)" : "";
  return [
    ...(oneByOne ? [
      [[["←"]], "이전 문항" + outsidePdf],
      [[["→"]], "답안 채점·다음 문항" + outsidePdf],
      [[["Ctrl/⌘", "Enter"]], "답안 입력 중에도 채점·다음 문항"],
    ] : [[[["←"], ["→"]], "이전·다음 문항" + outsidePdf]]),
    [[["1"], ["9"]], "답 번호 고르기", "–"],
    [[["F"]], "다시 볼 문항 표시"],
    [[["H"]], pdf ? "형광펜" : "선택한 글 형광펜 표시 (선택한 글이 없으면 형광펜 도구)"],
    [[["P"]], "펜"],
    [[["E"]], "지우개"],
    [[["V"], ["Esc"]], pdf ? "이동 (필기 끄기)" : "선택·스크롤 (필기 끄기)"],
    [[["Ctrl/⌘", "Z"]], "되돌리기"],
    [[["Ctrl/⌘", "Shift", "Z"], ["Ctrl", "Y"]], "다시 실행"],
    [[["Ctrl/⌘", "S"]], "답안 바로 저장"],
  ];
}

function ScanSheet({questions, answers, flags, current, navigate, pdf, checked, navigationDisabled}) {
  return <section aria-label="답안표" className="qb-exam-omr">
    <div className="qb-exam-subhead"><h3>OMR 답안표</h3><span>{questions.filter(item => hasAnswer(answers[item.id])).length} / {questions.length}</span></div>
    <p>{[
      ...(checked ? [[<kbd>←</kbd>, "이전 문항"], [<kbd>→</kbd>, "채점·다음"]] : [[<><kbd>←</kbd> <kbd>→</kbd></>, "문항 이동"]]),
      [<><kbd>1</kbd>–<kbd>9</kbd></>, "답 고르기"],
      [<kbd>F</kbd>, "다시 볼 문항"],
      [<kbd>H</kbd>, "형광펜"],
      [<kbd>P</kbd>, "펜"],
    ].map(([keys, label], index) => <span key={label}>{index > 0 && " · "}<span className="qb-exam-keyhint">{keys} {label}</span></span>)}</p>
    <details className="qb-exam-shortcuts">
      <summary>단축키 모두 보기</summary>
      <dl>
        {shortcutRows(pdf, Boolean(checked)).map(([combos, label, joiner = " / "]) => <div key={label}>
          <dt>{combos.map((keys, index) => <span key={index}>{index > 0 && joiner}<Keys keys={keys} /></span>)}</dt>
          <dd>{label}</dd>
        </div>)}
      </dl>
    </details>
    <div className="qb-exam-omr-list">
      {questions.map((question, index) => {
        const grade = checked?.[question.id];
        const verdict = !grade ? "" : !Number.isFinite(grade.score) ? "qb-exam-omr-reveal" : grade.score >= question.points ? "qb-exam-omr-correct" : "qb-exam-omr-wrong";
        return <button type="button" key={question.id} className={[index === current && "qb-exam-omr-current", verdict].filter(Boolean).join(" ")} aria-current={index === current ? "step" : undefined} disabled={navigationDisabled} onClick={() => navigate(index)}>
        <strong>{questionNumber(question, index)}{flags.includes(question.id) && <Flag size={13} className="qb-exam-flag" aria-label="다시 볼 문항" />}
          {verdict === "qb-exam-omr-correct" && <Check size={13} className="qb-exam-omr-mark" aria-label="맞힘" />}
          {verdict === "qb-exam-omr-wrong" && <X size={13} className="qb-exam-omr-mark" aria-label="틀림" />}</strong>
        {["single", "multiple"].includes(question.type) ? <span className="qb-exam-bubbles">{question.choices.map((_, choice) => <span className={answers[question.id]?.includes(choice) ? "qb-exam-bubble-on" : ""} key={choice}>{choice + 1}</span>)}</span> : <span className="qb-exam-written-indicator">{hasAnswer(answers[question.id]) ? <><Check size={14} /> 작성함</> : "미작성"}</span>}
      </button>;
      })}
    </div>
  </section>;
}

// The explanation row of a reviewed question, with the AI helper's button beside it. With the
// helper on, a question without an explanation still gets the row, so it can be asked about.
function ExplanationRow({question, label = "해설"}) {
  const ai = useAiAssistant()?.canAsk(question.id);
  if (!question.explanation && !ai) return null;
  return <div className="qb-exam-explanation"><dt>{label}</dt><dd>
    {question.explanation ? <ExamText>{question.explanation}</ExamText> : <span className="qb-exam-muted">등록된 해설이 없어요. AI 도우미가 직접 풀이해 드려요.</span>}
    <AskAiButton questionId={question.id} />
  </dd></div>;
}

function PencilMark({className, label, children}) {
  const id = useId().replace(/[^\w-]/g, "");
  return <svg className={`qb-exam-pencil-mark ${className}`} viewBox="0 0 64 64"
    role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    <defs>
      {/* A pencil line is a little uneven and grainy, not a clean vector stroke. */}
      <filter id={`${id}-pencil`} x="-15%" y="-15%" width="130%" height="130%">
        <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="2" seed="4" result="wobble" />
        <feDisplacementMap in="SourceGraphic" in2="wobble" scale="1.3" xChannelSelector="R" yChannelSelector="G" result="line" />
        <feTurbulence type="fractalNoise" baseFrequency="2.4" numOctaves="1" seed="9" result="grain" />
        <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1.3 0 0 0 1.5" result="paper" />
        <feComposite in="line" in2="paper" operator="in" />
      </filter>
    </defs>
    <g filter={`url(#${id}-pencil)`}>{children}</g>
  </svg>;
}

// A circle for full marks and a cross for a missed question, drawn over the number.
function GradeMark({correct}) {
  return <PencilMark className={`qb-exam-grade-mark ${correct ? "qb-exam-grade-correct" : "qb-exam-grade-wrong"}`} label={correct ? "맞음" : "틀림"}>
    {correct ?
      <path pathLength="1" d="M41 10.5C27 7 10.5 14.5 9.5 31C8.5 47.5 21 55.5 33 55C46.5 54.5 55.5 44 55 30.5C54.5 17.5 44.5 9 29 9.5" /> :
      <>
        <path pathLength="1" d="M15 13C26 24 38 37.5 51 52" />
        <path pathLength="1" d="M50 12.5C38.5 25.5 27 39 13.5 52.5" />
      </>}
  </PencilMark>;
}

export function GradedQuestionNumber({number, score, points, flagged = false}) {
  const value = typeof score === "string" && score.trim() ? Number(score) : score;
  const graded = Number.isFinite(value) && value >= 0 && value <= points;
  const correct = value === points;
  const markedNumber = <span className="qb-exam-review-number">{number}{graded && <GradeMark key={correct ? "correct" : "wrong"} correct={correct} />}</span>;
  return flagged ? <span className="qb-exam-review-flagged">{markedNumber}
    <PencilMark className="qb-exam-review-star">
      <path pathLength="1" d="M30.5 7.5L38.5 24L56 26L42 37.5L46.5 55L31 45.5L15.5 55.5L19 37.8L6.5 26L24 23.8L31 7" />
    </PencilMark>
    <span className="qb-exam-review-star-label">다시 볼 문항</span>
  </span> : markedNumber;
}

export function ReviewedQuestion({question, answer: submitted, answerLabel = "내 답안", memoLabel = "내 메모", grade, number, passage, instruction, pdf, reviewNotes, inlinePassageId}) {
  const answer = typeof submitted === "string" || Array.isArray(submitted) ? submitted : undefined;
  const questionInk = !pdf && reviewNotes ? readReviewedInk(reviewNotes.storage, `${reviewNotes.attemptId}:sheet:${question.id}`) : null;
  const memo = reviewNotes?.storage.getItem(`qb:exam-memo:${reviewNotes.attemptId}:${question.id}`)?.slice(0, 6000);
  const choice = ["single", "multiple"].includes(question.type) && question.choices?.length > 0;
  return <div className="qb-exam-sheet-body">
    <QuestionBody question={question} passage={passage} number={number} instruction={instruction} reviewNotes={reviewNotes} inlinePassageId={inlinePassageId} questionInk={questionInk}>
      {questionInk ? <fieldset className="qb-exam-answer-field" disabled>
        <AnswerInput question={question} answer={answer} checked />
      </fieldset> : choice &&
        <ChoiceInput question={question} answer={answer} setAnswer={() => {}} pdf={pdf} checked />}
    </QuestionBody>
    <dl>
      <div><dt>{answerLabel}</dt><dd><AnswerText question={question} answer={answer} /></dd></div>
      {memo && <div><dt>{memoLabel}</dt><dd>{memo}</dd></div>}
      {question.correct?.length > 0 && <div><dt>정답</dt><dd><KeyText question={question} /></dd></div>}
      {grade?.feedback && <div><dt>{grade.ai ? "AI 피드백" : "피드백"}</dt><dd><ExamText>{grade.feedback}</ExamText></dd></div>}
      <ExplanationRow question={question} label={question.type === "essay" ? "모범 답안" : "해설"} />
    </dl>
  </div>;
}

// onBack("restart") asks the exam workspace to start a fresh attempt of a practice exam.
export function AttemptReview(props) {
  const [fresh, setFresh] = useState(null);
  const current = fresh?.attempt.id === props.attempt.id ? fresh : props;
  const {attempt, exam} = current;
  const hasWorkspace = Object.hasOwn(attempt, "workspace");
  const path = props.endpoint && `${props.endpoint}/attempts/${attempt.id}${hasWorkspace ? "?workspace=0" : ""}`;
  useGradePolling(path, hasPendingGrading(attempt), async signal => {
    const response = await fetch(path, {credentials: "same-origin", cache: "no-store", signal});
    return response.ok ? response.json() : null;
  }, result => {
    if (!result.attempt || !result.exam) return;
    const nextAttempt = hasWorkspace && !Object.hasOwn(result.attempt, "workspace")
      ? {...result.attempt, workspace: attempt.workspace} : result.attempt;
    setFresh({...result, attempt: nextAttempt});
  });
  return <AiAssistantProvider exam={exam} attempt={attempt} endpoint={props.endpoint}><ReviewScreen {...props} exam={exam} attempt={attempt} /></AiAssistantProvider>;
}

// The notes of a finished attempt, read-only: what the account kept (for the learner, or a
// teacher grading it), else for the learner's own older attempts what this browser still has.
export function useReviewNotes(attempt, {fromBrowser = true} = {}) {
  const own = Object.hasOwn(attempt, "workspace");
  const saved = attempt.workspace;
  const id = attempt.id;
  const [legacy, setLegacy] = useState(null);
  useEffect(() => {
    if (!own || saved || !fromBrowser) return;
    try { setLegacy({id, notes: collectNotes(window.localStorage, id)}); } catch {}
  }, [own, saved, id, fromBrowser]);
  const notes = own ? saved?.notes ?? (!saved && legacy?.id === id ? legacy.notes : null) : null;
  return useMemo(() => notes && ({attemptId: id, storage: {getItem: key => Object.hasOwn(notes, key) ? notes[key] : null}}), [notes, id]);
}

function ReviewScreen({exam, attempt, endpoint, onBack}) {
  const [mistakes, setMistakes] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const reviewNotes = useReviewNotes(attempt);
  const grades = attempt.grades ?? {};
  const flags = new Set(attempt.workspace?.flags);
  const visible = attempt.resultsVisible;
  const practice = exam.settings?.mode === "practice";
  const isMissed = question => Number.isFinite(grades[question.id]?.score) && grades[question.id].score < question.points;
  const missed = exam.questions.filter(isMissed);
  const missedCount = missed.length;
  const scored = hasReportedScore(attempt);
  const startRetry = () => setRetrying(true);
  if (retrying && visible && missedCount) {
    return <ExamRetry exam={exam} attempt={attempt} questions={missed} endpoint={endpoint} onExit={() => {
      setRetrying(false);
      window.scrollTo({top: 0});
    }} />;
  }
  return <div className="qb-exam-workspace">
    <header className="qb-exam-page-heading">
      <div><button type="button" className="qb-exam-back" onClick={() => onBack()}><ArrowLeft size={16} /> 시험 상세</button><div className="qb-exam-card-title"><h2>{exam.title}</h2>{practice && <span className="qb-exam-tag qb-exam-tag-practice">모의시험</span>}</div><p>{visible ? practice ? "모의시험 결과 · 언제든 다시 풀 수 있어요" : "응시 결과" : "답안이 제출되었습니다"}</p></div>
      <div className="qb-exam-stack">
        {visible && scored && <div className="qb-exam-score"><strong><CountUp value={attempt.score} /></strong><span>/ {attempt.maxScore}점</span></div>}
        {visible && exam.format === "pdf" && endpoint && <PdfLinks exam={exam} results endpoint={endpoint} attemptId={attempt.id} />}
        {visible && (missedCount > 0 || practice) && <div className="qb-exam-inline-actions qb-exam-review-actions">
          {practice && <PracticeRestartButton onRestart={() => onBack(attempt.oneByOne && allowsOneByOne(exam.settings) ? "restart-one" : "restart")} />}
          {missedCount > 0 && <RetryLauncher attempt={attempt} questions={missed} onStart={startRetry} />}
        </div>}
      </div>
    </header>
    {visible && exam.format === "pdf" && endpoint && exam.documents?.question && <>
      <button type="button" className="qb-exam-button" aria-expanded={showOriginal} onClick={() => setShowOriginal(value => !value)}>
        {showOriginal ? "문제지와 필기 닫기" : "문제지와 필기 보기"}
      </button>
      {showOriginal && <ExamPdfViewer url={examPdfUrl(endpoint, "question", attempt.id)} reviewNotes={reviewNotes} />}
    </>}
    {attempt.codeGrading && <p className="qb-exam-panel qb-exam-code-grading-note" role="status"><Clock3 size={17} aria-hidden="true" /> 코드 답안을 자동으로 채점하고 있어요.{visible && " 채점이 끝나면 여기에 점수가 표시돼요."}</p>}
    <ExamAiGradingStatus active={visible && attempt.aiGrading} detail="채점이 끝나면 서술형 점수와 피드백을 여기에 표시해요." />
    {!visible ? <section className="qb-exam-panel qb-exam-empty"><h3>결과 공개 대기 중</h3><p>선생님이 설정한 공개 시점에 정답과 해설을 볼 수 있습니다.</p></section> : <>
      <div className="qb-exam-tabs" aria-label="결과 보기">
        <button type="button" aria-pressed={!mistakes} onClick={() => setMistakes(false)}>전체 문항</button>
        <button type="button" aria-pressed={mistakes} onClick={() => setMistakes(true)}>오답노트 {missedCount}</button>
      </div>
      <section className="qb-exam-review-list">
        {mistakes && missedCount === 0 && <div className="qb-exam-panel qb-exam-empty"><h3>오답노트에 문항이 없습니다</h3><p>채점에서 감점된 문항이 여기에 표시됩니다.</p></div>}
        {mistakes && missedCount > 0 && <div className="qb-exam-panel qb-exam-retry-callout">
          <p><strong>틀린 {missedCount}문항만 다시 풀어 보세요.</strong> 바로 채점하고 해설을 보여 주며, 기록된 점수는 바뀌지 않아요.</p>
          <RetryLauncher attempt={attempt} questions={missed} onStart={startRetry} primary={false} />
        </div>}
        {exam.questions.map((question, index) => ({question, index})).filter(({question}) => !mistakes || isMissed(question)).map(({question, index}, position, shown) => {
          const grade = grades[question.id];
          const completed = Number.isFinite(grade?.score);
          // As on the paper, a shared passage is printed once, over the first of its questions in a row.
          const passage = shown[position - 1]?.question.passageId === question.passageId ? null : exam.passages.find(item => item.id === question.passageId);
          return <article className="qb-exam-panel qb-exam-review qb-exam-sheet" key={question.id} data-question-id={question.id}>
            <div className="qb-exam-subhead"><h3>문항 <GradedQuestionNumber number={questionNumber(question, index)} score={grade?.score} points={question.points} flagged={flags.has(question.id)} /></h3><span className="qb-exam-review-tags">
              {grade?.ai && <span className="qb-exam-tag qb-exam-ai-tag" title="AI가 채점 기준에 맞춰 매긴 점수예요. 선생님이 바꿀 수 있어요.">AI 채점</span>}
              <span className={isMissed(question) ? "qb-exam-tag qb-exam-tag-danger" : "qb-exam-tag"}>{completed ? `${grade.score} / ${question.points}점` : attempt.aiGrading && question.type === "essay" ? "AI 채점 중" : "채점 대기"}</span>
            </span></div>
            <ReviewedQuestion question={question} answer={attempt.answers?.[question.id]} grade={grade} number={questionNumber(question, index)}
              passage={passage} instruction={passage && passageInstruction(exam.questions, question.passageId)} pdf={exam.format === "pdf"}
              reviewNotes={reviewNotes} inlinePassageId={reviewNotes && repeatedInlinePassageId(exam.questions, question)} />
          </article>;
        })}
      </section>
    </>}
  </div>;
}

// The first question not yet checked, where 한 문제씩 풀기 picks up after a reload.
function resumeAt(exam, attempt) {
  if (!attempt.oneByOne) return 0;
  const next = exam.questions.findIndex(item => !Object.hasOwn(attempt.checked ?? {}, item.id));
  return next < 0 ? exam.questions.length - 1 : next;
}

// Opening an attempt brings back what 임시저장 put in the account (notes, flags, the question
// last open) when this browser has not had it yet. It runs before the notes are first read.
function openWorkspace(exam, attempt) {
  const saved = attempt.workspace;
  let restored = false;
  try { restored = restoreWorkspace(localStorage, attempt.id, saved); } catch {}
  let flags = null;
  try {
    const stored = JSON.parse(sessionStorage.getItem(flagsKey(attempt.id)));
    if (Array.isArray(stored)) flags = stored;
  } catch {}
  if (restored || !flags) flags = Array.isArray(saved?.flags) ? saved.flags : flags ?? [];
  const position = Number.isInteger(saved?.position) && saved.position < exam.questions.length ? saved.position : 0;
  return {flags, current: attempt.oneByOne ? resumeAt(exam, attempt) : position};
}

const savedTime = new Intl.DateTimeFormat("ko-KR", {hour: "numeric", minute: "2-digit"});

// 지문 나란히 보기: a shared passage on the left and its question on the right, on screens wide
// enough for two columns. Touch screens (tablets) start with it on; the choice is kept here.
const splitKey = "qb:exam-split";
function readSplit() {
  try {
    const saved = localStorage.getItem(splitKey);
    return saved === null ? null : saved === "1";
  } catch {
    return null;
  }
}

const AUTOSAVE_KEY = "qb:exam-autosave";
const NOTES_SYNC_MS = 5000;

export default function ExamAttempt({exam: initialExam, attempt, api, endpoint, onBack, onReset, onUnavailable}) {
  // 한 문제씩 풀기 (a practice attempt): each question is graded, with its key and explanation,
  // when the student presses 다음, and its answer is final from then on.
  const oneByOne = Boolean(attempt.oneByOne);
  const [opened] = useState(() => openWorkspace(initialExam, attempt));
  const [exam, setExam] = useState(initialExam);
  const [checked, setChecked] = useState(attempt.checked ?? {});
  const [checkQuestionId, setCheckQuestionId] = useState(null);
  const [deferredAi, setDeferredAi] = useState({});
  const [codeRetry, setCodeRetry] = useState(null);
  const [current, setCurrent] = useState(opened.current);
  const [answers, setAnswers] = useState(attempt.answers ?? {});
  const [status, setStatus] = useState("저장 완료");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [review, setReview] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [seconds, setSeconds] = useState(null);
  const [flags, setFlags] = useState(opened.flags);
  const [savingNow, setSavingNow] = useState(false);
  const [savedNote, setSavedNote] = useState(null);
  // 자동저장: on, answers go up as they change and the notes every few seconds; off (this device's
  // choice), only 임시저장, the hand-in and the last seconds before the time runs out save them.
  const [autosave, setAutosave] = useState(true);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);
  // 새로 응시하기 (풀이 초기화): this attempt is handed in and a new one starts, while attempts are left.
  const [restarting, setRestarting] = useState(false);
  const restartable = attempt.newAttempts !== 0;
  // Tablets: the answer sheet opens over the page from the bar, so the question gets the width.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [splitChoice, setSplitChoice] = useState(readSplit);
  const touch = useMedia("(pointer: coarse)");
  const wide = useMedia("(min-width: 900px)");
  const tablet = useMedia("(pointer: coarse) and (min-width: 600px)");
  const fullscreen = useFullscreen();
  const drawerClose = useRef(null);
  const sheetBody = useRef(null);
  const attemptNav = useRef(null);
  const resetHeading = useRef(null);
  // The notes, flags and question last sent to the account, to send them only when they change.
  const workspaceSent = useRef(workspaceText(attempt.workspace ?? {}));
  const syncing = useRef(Promise.resolve(true));
  const flagsRef = useRef(flags);
  const currentRef = useRef(current);
  const answersRef = useRef(answers);
  const revision = useRef(0);
  const savedRevision = useRef(0);
  const saving = useRef(Promise.resolve());
  const finalizing = useRef(false);
  const timerEnded = useRef(false);
  const heading = useRef(null);
  const nextButton = useRef(null);
  const confirmHeading = useRef(null);
  const pdfNotes = useRef(null);
  const [passageTools] = useState(createPassageTools);
  const readingSize = useSyncExternalStore(passageTools.subscribe, passageTools.size, passageTools.size);
  const bar = useRef(null);
  const [timeNotice, setTimeNotice] = useState("");
  const answerEndpoint = `${endpoint}/attempts/${attempt.id}`;
  const question = exam.questions[current];
  const sharedPassage = exam.format === "pdf" || !question ? null : exam.passages.find(passage => passage.id === question.passageId) ?? null;
  const inlinePassageId = exam.format !== "pdf" ? repeatedInlinePassageId(exam.questions, question) : null;
  // Wide screens set the passage beside the question; a tablet held upright, above it in a box of its own.
  const splitFits = wide || tablet;
  const split = splitFits && (splitChoice ?? touch) && Boolean(sharedPassage);
  const unanswered = exam.questions.filter(item => !hasAnswer(answers[item.id])).length;
  const isChecked = oneByOne && Boolean(question) && Object.hasOwn(checked, question.id);
  const essayAi = oneByOne && question?.type === "essay" && exam.settings?.aiGrading === true && hasAnswer(answers[question.id]);
  const checking = checkQuestionId !== null;
  const checkingEssay = checkQuestionId === question?.id && essayAi;
  const lastQuestion = current === exam.questions.length - 1;
  const nextBlocked = checking || submitting || resetting || restarting || confirm || resetConfirm;
  const nextShortcuts = lastQuestion && isChecked ? oneByOneEnterKeys : oneByOneEnterKeys + " ArrowRight";
  const retryMessage = codeRetry?.id === question?.id ? codeRetry?.message : "";
  const unchecked = oneByOne ? exam.questions.filter(item => !Object.hasOwn(checked, item.id)) : [];
  const rightCount = exam.questions.filter(item => Number.isFinite(checked[item.id]?.score) && checked[item.id].score >= item.points).length;
  const feedbackHeading = useRef(null);
  const nearDeadline = seconds !== null && seconds <= 3;
  const closed = Boolean(review || unavailable);
  useUnsavedWarning("아직 저장되지 않은 답안이 있습니다. 시험 화면을 나갈까요?", !closed && status !== "저장 완료");

  const markUnavailable = useCallback(failure => {
    if (failure.status !== 404) return false;
    finalizing.current = true;
    setUnavailable(true);
    return true;
  }, []);

  useEffect(() => {
    try {
      if (review) sessionStorage.removeItem(flagsKey(attempt.id));
      else sessionStorage.setItem(flagsKey(attempt.id), JSON.stringify(flags));
    } catch {
      // The current session still keeps its flags when browser storage is unavailable.
    }
  }, [attempt.id, flags, review]);

  const persist = useCallback(() => {
    const save = async () => {
      if (finalizing.current || savedRevision.current === revision.current) return;
      const version = revision.current;
      const snapshot = answersRef.current;
      setStatus("저장 중…");
      try {
        const result = await api(answerEndpoint, method("PUT", {answers: snapshot}));
        if (result.attempt.status !== "active" && result.exam) {
          setReview(result);
          finalizing.current = true;
        }
        savedRevision.current = version;
        setStatus(savedRevision.current === revision.current ? "저장 완료" : "저장 대기");
      } catch (failure) {
        if (!markUnavailable(failure)) setStatus("저장 실패");
      }
    };
    saving.current = saving.current.then(save);
    return saving.current;
  }, [answerEndpoint, api, markUnavailable]);

  useEffect(() => {
    flagsRef.current = flags;
    currentRef.current = current;
  }, [flags, current]);

  const currentWorkspace = useCallback(() => {
    try {
      return {notes: collectNotes(localStorage, attempt.id), flags: flagsRef.current, position: currentRef.current};
    } catch {
      return null;
    }
  }, [attempt.id]);

  const submissionData = useCallback(() => {
    const workspace = currentWorkspace();
    // Leave oversized notes in this browser and submit the answers with the last saved copy.
    const fits = workspace && Object.keys(workspace.notes).length <= 2000 &&
      new TextEncoder().encode(JSON.stringify(workspace)).byteLength <= 3 * 1024 * 1024;
    return {answers: answersRef.current, ...(fits ? {workspace} : {})};
  }, [currentWorkspace]);

  // Sends the notes, flags and current question to the account when they changed. Resolves
  // to whether the account has them.
  const syncNotes = useCallback(() => {
    const sync = async () => {
      if (finalizing.current) return true;
      const workspace = currentWorkspace();
      if (!workspace) return false;
      const text = workspaceText(workspace);
      if (text === workspaceSent.current) return true;
      try {
        const result = await api(`${answerEndpoint}/notes`, method("PUT", workspace));
        // An attempt that has ended answers with its results instead; the answers' save shows them.
        if (!result?.savedAt) return true;
        workspaceSent.current = text;
        try { markSynced(localStorage, attempt.id, result.savedAt); } catch {}
        return true;
      } catch (failure) {
        markUnavailable(failure);
        return false;
      }
    };
    syncing.current = syncing.current.then(sync);
    return syncing.current;
  }, [answerEndpoint, api, attempt.id, currentWorkspace, markUnavailable]);

  // 임시저장: the answers and everything else on the screen go to the account at once, to go on
  // later or from another device.
  async function saveNow() {
    if (finalizing.current || savingNow) return;
    setSavingNow(true);
    setSavedNote(null);
    await persist();
    const notesSaved = await syncNotes();
    setSavingNow(false);
    if (finalizing.current) return;
    setSavedNote(notesSaved && savedRevision.current === revision.current
      ? {ok: true, text: `임시저장했어요 · ${savedTime.format(new Date())} · 이 계정으로 다른 기기에서도 이어서 풀 수 있어요.`}
      : {ok: false, text: "임시저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."});
  }

  useEffect(() => {
    if (!savedNote?.ok) return undefined;
    const handle = window.setTimeout(() => setSavedNote(null), 6000);
    return () => window.clearTimeout(handle);
  }, [savedNote]);

  // The notes also go up on their own every few seconds (only when they changed), so little is
  // lost if the tab closes.
  useEffect(() => {
    if (closed || !autosave) return undefined;
    const handle = window.setInterval(syncNotes, NOTES_SYNC_MS);
    return () => window.clearInterval(handle);
  }, [closed, syncNotes, autosave]);

  useEffect(() => {
    if (!closed && nearDeadline) syncNotes();
  }, [closed, nearDeadline, syncNotes]);

  // 초기화: answers, notes and flags go and the attempt starts over; the time limit keeps running.
  async function reset() {
    if (resetting) return;
    setResetting(true);
    setError("");
    finalizing.current = true;
    try {
      await saving.current;
      await syncing.current;
      const result = await api(`${answerEndpoint}/reset`, method("POST", {}));
      if (result.attempt.status !== "active") {
        setReview(result);
        return;
      }
      try {
        clearNotes(localStorage, attempt.id);
        sessionStorage.removeItem(flagsKey(attempt.id));
        if (result.attempt.workspace?.savedAt) markSynced(localStorage, attempt.id, result.attempt.workspace.savedAt);
      } catch {}
      savedRevision.current = revision.current;
      setStatus("저장 완료");
      onReset(result);
    } catch (failure) {
      if (!markUnavailable(failure)) {
        finalizing.current = false;
        setError(failure.message || "초기화하지 못했어요. 다시 시도해 주세요.");
      }
      setResetting(false);
    }
  }

  // 새로 응시: the answers on the screen are handed in with this attempt, which is graded like
  // any submission; the new attempt starts blank, with its own time.
  async function restart() {
    if (restarting) return;
    setRestarting(true);
    setError("");
    finalizing.current = true;
    try {
      await saving.current;
      const result = await api(`${answerEndpoint}/restart`, method("POST", submissionData()));
      try {
        sessionStorage.removeItem(flagsKey(attempt.id));
      } catch {}
      savedRevision.current = revision.current;
      onReset(result);
    } catch (failure) {
      if (!markUnavailable(failure)) {
        finalizing.current = false;
        setError(failure.message || "새로 응시하지 못했어요. 다시 시도해 주세요.");
      }
      setRestarting(false);
    }
  }

  function setAnswer(value) {
    if (finalizing.current || isChecked) return;
    const update = {...answersRef.current, [question.id]: value};
    answersRef.current = update;
    revision.current += 1;
    setStatus("저장 대기");
    setAnswers(update);
  }

  const submit = useCallback(async () => {
    if (finalizing.current) return;
    finalizing.current = true;
    setSubmitting(true);
    setError("");
    try {
      await saving.current;
      const result = await api(`${answerEndpoint}/submit`, method("POST", submissionData()));
      savedRevision.current = revision.current;
      setReview(result);
      setConfirm(false);
    } catch (failure) {
      if (!markUnavailable(failure)) {
        setError(failure.message || "제출에 실패했습니다. 다시 시도해 주세요.");
        finalizing.current = false;
      }
    } finally {
      setSubmitting(false);
    }
  }, [answerEndpoint, api, markUnavailable, submissionData]);

  async function check() {
    if (finalizing.current || checking || !question || isChecked) return;
    setCheckQuestionId(question.id);
    if (essayAi) {
      setConfirm(false);
      setResetConfirm(false);
    }
    setError("");
    setCodeRetry(current => current?.id === question.id ? null : current);
    try {
      await saving.current;
      const version = revision.current;
      const result = await api(`${answerEndpoint}/check`, method("POST", {questionId: question.id, answers: answersRef.current}));
      if (result.attempt.status !== "active") {
        finalizing.current = true;
        setReview(result);
        return;
      }
      savedRevision.current = Math.max(savedRevision.current, version);
      setStatus(savedRevision.current === revision.current ? "저장 완료" : "저장 대기");
      const checkedNow = result.attempt.checked ?? {};
      // The server may have already frozen this answer in another tab.
      if (result.attempt.answers && Object.hasOwn(checkedNow, question.id)) {
        const savedAnswers = {...answersRef.current};
        if (Object.hasOwn(result.attempt.answers, question.id)) savedAnswers[question.id] = result.attempt.answers[question.id];
        else delete savedAnswers[question.id];
        answersRef.current = savedAnswers;
        setAnswers(savedAnswers);
      }
      setExam(result.exam);
      setChecked(checkedNow);
      if (result.aiGradingDeferred) setDeferredAi(previous => ({...previous, [question.id]: true}));
      requestAnimationFrame(() => {
        if (currentRef.current === current && !finalizing.current) feedbackHeading.current?.focus();
      });
    } catch (failure) {
      if (question.type === "code" && failure.status === 503) {
        setCodeRetry({id: question.id, message: failure.message});
      } else if (!markUnavailable(failure)) {
        setError(failure.message || "채점하지 못했어요. 다시 시도해 주세요.");
      }
    } finally {
      setCheckQuestionId(null);
    }
  }

  function nextQuestion() {
    if (finalizing.current || nextBlocked) return;
    if (!isChecked) check();
    else if (!lastQuestion) navigate(current + 1);
    else if (unchecked.length) setConfirm(true);
    else submit();
  }

  useEffect(() => {
    if (savedRevision.current === revision.current || closed || (!autosave && !nearDeadline)) return;
    const handle = window.setTimeout(persist, nearDeadline ? 0 : 650);
    return () => window.clearTimeout(handle);
  }, [answers, persist, closed, nearDeadline, autosave]);

  useEffect(() => {
    try {
      if (localStorage.getItem(AUTOSAVE_KEY) === "off") setAutosave(false);
    } catch {}
  }, []);

  function chooseAutosave(on) {
    setAutosave(on);
    try {
      if (on) localStorage.removeItem(AUTOSAVE_KEY);
      else localStorage.setItem(AUTOSAVE_KEY, "off");
    } catch {}
    // Turned back on: what waited goes up now.
    if (on) {
      persist();
      syncNotes();
    }
  }

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (confirm) confirmHeading.current?.focus();
  }, [confirm]);

  // Focus mode: while answering, the app chrome (sidebar, class header, tabs) steps
  // aside so the questions, timer and submit button own the whole screen.
  useEffect(() => {
    if (closed) return;
    const root = document.documentElement;
    root.dataset.qbFocus = "exam";
    window.scrollTo(0, 0);
    return () => { delete root.dataset.qbFocus; };
  }, [closed]);

  // The note tools stick under the attempt bar, whose height changes with the screen width.
  useEffect(() => {
    const node = bar.current;
    if (closed || !node) return;
    const root = node.parentElement;
    const observer = new ResizeObserver(() => root.style.setProperty("--qb-attempt-bar", `${node.offsetHeight}px`));
    observer.observe(node);
    return () => observer.disconnect();
  }, [closed]);

  // The separated passage stays between the tool bar and the tablet's fixed navigation controls.
  useEffect(() => {
    const tools = sheetBody.current?.querySelector(".qb-note-toolbar");
    const passage = wide && sheetBody.current?.querySelector(".qb-exam-split > .qb-reading-passage");
    const navigation = attemptNav.current;
    const root = bar.current?.parentElement;
    if (closed || !split || !tools || !navigation || !root) return;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--qb-note-toolbar", `${tools.offsetHeight}px`);
      root.style.setProperty("--qb-attempt-nav-height", `${navigation.offsetHeight}px`);
      if (passage) passage.style.setProperty("--qb-split-scrollbar", `${passage.offsetWidth - passage.clientWidth}px`);
    });
    observer.observe(tools);
    observer.observe(navigation);
    if (passage) observer.observe(passage);
    return () => observer.disconnect();
  }, [closed, split, wide, current]);

  useEffect(() => {
    if (!attempt.expiresAt || closed) return;
    const expiresAt = new Date(attempt.expiresAt).getTime();
    const offset = attempt.serverNow ? new Date(attempt.serverNow).getTime() - Date.now() : 0;
    function tick() {
      const left = Math.max(0, Math.ceil((expiresAt - Date.now() - offset) / 1000));
      setSeconds(left);
      if (left === 300 || left === 60) setTimeNotice(`남은 시간 ${left / 60}분입니다.`);
      if (left === 0 && !timerEnded.current) {
        timerEnded.current = true;
        submit();
      }
    }
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [attempt.expiresAt, attempt.serverNow, closed, submit]);

  useEffect(() => {
    if (closed || !autosave) return;
    function onVisibility() {
      if (document.visibilityState === "hidden") {
        persist();
        syncNotes();
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [persist, syncNotes, closed, autosave]);

  useEffect(() => {
    if (resetConfirm) resetHeading.current?.focus();
  }, [resetConfirm]);

  useEffect(() => {
    if (sheetOpen) drawerClose.current?.focus();
  }, [sheetOpen]);

  function navigate(index) {
    if (checkingEssay) return;
    setCurrent(Math.max(0, Math.min(exam.questions.length - 1, index)));
    setSheetOpen(false);
    heading.current?.focus();
  }

  function chooseSplit(value) {
    setSplitChoice(value);
    try { localStorage.setItem(splitKey, value ? "1" : "0"); } catch {}
  }

  function jumpTo(index) {
    setConfirm(false);
    navigate(index);
  }

  function toggleFlag() {
    setFlags(current => current.includes(question.id) ? current.filter(id => id !== question.id) : [...current, question.id]);
  }

  function chooseByKey(choice) {
    if (!["single", "multiple"].includes(question.type) || choice >= question.choices.length) return false;
    const previous = answers[question.id] ?? [];
    setAnswer(question.type === "multiple" ? previous.includes(choice) ? previous.filter(value => value !== choice) : [...previous, choice].sort((a, b) => a - b) : [choice]);
    return true;
  }

  // Note tools: the PDF viewer's on a PDF exam, otherwise the passages on screen.
  function noteAction(action) {
    if (exam.format === "pdf") {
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

  // Window-wide, so the keys work after clicking passage text (focus on <body>) or a choice.
  const keyboard = useEffectEvent(event => {
    if (!question || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const {target} = event;
    const typing = isTypingTarget(target);
    const withCommand = event.ctrlKey || event.metaKey;
    const enter = event.key === "Enter" && !(event.ctrlKey && event.metaKey);
    const nextArrow = event.key === "ArrowRight" && !withCommand;
    if (oneByOne && !event.altKey && !event.shiftKey && (enter || nextArrow)) {
      if (confirm || resetConfirm || sheetOpen ||
          target.closest?.("[role=dialog], [role=alertdialog], dialog, .qb-exam-pdf-view") ||
          document.querySelector("dialog[open], .qb-ai-panel:not([hidden])")) return;
      const control = target.closest?.(nextControlSelector);
      if (control && !(enter && withCommand && control === nextButton.current)) return;
      const input = target.closest?.("input");
      const answerInput = target.closest?.(".qb-exam-answer-field input, .qb-exam-answer-field textarea");
      if (input?.type === "checkbox" && !answerInput) return;
      // Leave the arrow to text cursors and native controls, and plain Enter to multiline editors.
      if (nextArrow && input) return;
      if (typing && !(enter && answerInput && (withCommand || input))) return;
      // The right arrow can check the last answer, but cannot submit the entire attempt.
      if (nextArrow && lastQuestion && isChecked) return;
      event.preventDefault();
      if (!event.repeat) nextQuestion();
      return;
    }
    const action = attemptShortcut(event);
    if (!action) return;
    if (action.type === "save") {
      event.preventDefault();
      if (!event.repeat && !submitting) saveNow();
      return;
    }
    const repeatable = action.type === "undo" || action.type === "redo";
    if (confirm || resetConfirm || submitting || (event.repeat && !repeatable) || typing ||
        event.target.closest?.("dialog, [role=dialog], [role=alertdialog]") || document.querySelector("dialog[open]")) return;
    let handled = false;
    if (action.type === "move") {
      // Inside the PDF viewer the arrow keys scroll the page.
      if (event.target.closest?.(".qb-exam-pdf-view")) return;
      navigate(current + action.step);
      handled = true;
    } else if (action.type === "choice") handled = chooseByKey(action.index);
    else if (action.type === "flag") {
      toggleFlag();
      handled = true;
    } else handled = noteAction(action);
    // Also stops a focused radio from changing the answer with its own arrow keys.
    if (handled) event.preventDefault();
  });

  useEffect(() => {
    if (closed) return;
    const listener = event => keyboard(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [closed]);

  async function back() {
    await persist();
    await syncNotes();
    if (savedRevision.current === revision.current || window.confirm("저장되지 않은 답안이 있습니다. 시험 화면을 나갈까요?")) onBack();
  }

  if (unavailable) return <section className="qb-exam-panel qb-exam-empty">
    <h2 role="alert">응시 화면을 열 수 없습니다</h2>
    <p>시험이 비공개로 바뀌었거나 응시 기록이 삭제됐을 수 있어요.</p>
    <button type="button" className="qb-exam-button" onClick={onUnavailable}>시험 목록으로 돌아가기</button>
  </section>;
  if (review) return <AttemptReview exam={review.exam} attempt={review.attempt} endpoint={endpoint} onBack={onBack} />;
  if (!question) return <div className="qb-exam-panel"><p>시험에 문항이 없습니다.</p><button type="button" className="qb-exam-button" onClick={onBack}>시험 상세로 돌아가기</button></div>;

  const pdf = exam.format === "pdf";
  const number = questionNumber(question, current);

  // The score sits after the question sentence, as on the paper; with no sentence (a PDF exam) it stays in the tag.
  const printed = Boolean(question.prompt?.trim());
  const responses = <>
      <section className={`qb-exam-panel qb-exam-attempt-paper${pdf ? "" : " qb-exam-sheet"}`}>
        <div className="qb-exam-subhead qb-exam-sheet-head">
          <h3 tabIndex="-1" ref={heading}>문항 {number}</h3>
          {!pdf && <p className="qb-exam-sheet-area" aria-hidden="true">{exam.subjectLabel || exam.subject} 영역</p>}
          <div className="qb-exam-inline-actions">
            <span className="qb-exam-tag">{TYPES[question.type]}{printed ? "" : ` · ${question.points}점`}</span>
            {splitFits && sharedPassage && <button type="button" className="qb-exam-button qb-exam-split-button" aria-pressed={split}
              title={wide ? "지문은 왼쪽, 문제는 오른쪽에 나란히 보여요" : "지문을 위쪽 상자에 따로 두고, 문제는 그 아래에 보여요"} onClick={() => chooseSplit(!split)}>
              {wide ? <Columns2 size={15} aria-hidden="true" /> : <Rows2 size={15} aria-hidden="true" />} {wide ? "지문 나란히" : "지문 따로 보기"}</button>}
            <button type="button" className="qb-exam-button qb-exam-flag-button" aria-pressed={flags.includes(question.id)}
              aria-keyshortcuts="F" onClick={toggleFlag}><Flag size={15} aria-hidden="true" /> <span className="qb-exam-flag-label">다시 볼 문항</span></button>
          </div>
        </div>
        {/* The text size scales the whole question, so notes stay on their words; a PDF exam keeps its notes on the PDF. */}
        <div ref={sheetBody} className={`qb-exam-question-body qb-exam-sheet-body${split ? " qb-exam-sheet-split" : ""}`}
          key={sharedPassage ? `passage:${sharedPassage.id}` : `question:${question.id}`} data-question-id={question.id}
          style={pdf ? undefined : {"--qb-reading-size": `${readingSize}px`, "--qb-scale": readingSize / BASE_READING_SIZE}}>
          {!pdf && <NoteToolbar key={question.id} memoKey={`qb:exam-memo:${attempt.id}:${question.id}`} />}
          <QuestionBody question={question} passage={sharedPassage ?? undefined} inlinePassageId={inlinePassageId} annotationKey={pdf ? undefined : attempt.id} split={split}
            number={number} instruction={passageInstruction(exam.questions, question.passageId)}>
            <fieldset className="qb-exam-answer-field" disabled={submitting || checking || resetting || restarting}>
              <AnswerInput question={question} answer={answers[question.id]} setAnswer={setAnswer} pdf={pdf} checked={isChecked} grade={checked[question.id]} />
              {!isChecked && hasAnswer(answers[question.id]) && <button type="button" className="qb-exam-back" onClick={() => setAnswer(["single", "multiple"].includes(question.type) ? [] : "")}><RotateCcw size={14} /> 답안 지우기</button>}
            </fieldset>
            {!isChecked && retryMessage && <p className="qb-exam-code-retry" role="alert">{retryMessage}</p>}
            <ExamAiGradingStatus active={checkingEssay} />
            {isChecked && <CheckFeedback question={question} answer={answers[question.id]} grade={checked[question.id]} headingRef={feedbackHeading} aiGrading={essayAi} aiDeferred={deferredAi[question.id]} />}
          </QuestionBody>
        </div>
        <div ref={attemptNav} className="qb-exam-attempt-nav">
          <button type="button" className="qb-exam-button" disabled={current === 0 || checkingEssay} onClick={() => navigate(current - 1)}><ChevronLeft size={17} /> 이전 문항</button>
          {oneByOne ? isChecked
            ? <button ref={nextButton} type="button" className="qb-exam-button qb-exam-primary" disabled={nextBlocked}
              aria-keyshortcuts={nextShortcuts} title="Ctrl/⌘ + Enter" onClick={nextQuestion}>
              {!lastQuestion ? "다음 문제" : submitting ? "채점 중…" : unchecked.length ? "끝내기" : "결과 보기"} <ArrowRight size={17} />
            </button>
            : <span className="qb-exam-check-action">
              <span id="qb-exam-check-hint" className="qb-exam-muted">
                {retryMessage ? "작성한 답안으로 다시 시도해요" : essayAi ? "AI가 채점 기준에 맞춰 평가해요" : "누르면 바로 채점해요"}
                {" · "}<kbd className="qb-exam-keyhint">Ctrl/⌘ + Enter</kbd>
              </span>
              <button ref={nextButton} type="button" className="qb-exam-button qb-exam-primary" disabled={nextBlocked}
                aria-describedby="qb-exam-check-hint" aria-keyshortcuts={nextShortcuts} onClick={nextQuestion}>
                {checking ? "채점 중…" : retryMessage ? "다시 채점" : "다음"} <ChevronRight size={17} />
              </button>
            </span>
            : lastQuestion ?
              <button type="button" className="qb-exam-button qb-exam-primary" disabled={submitting} onClick={() => setConfirm(true)}>제출하기 <ArrowRight size={17} /></button> :
              <button type="button" className="qb-exam-button" onClick={() => navigate(current + 1)}>다음 문항 <ChevronRight size={17} /></button>}
        </div>
      </section>
      {sheetOpen && <button type="button" className="qb-exam-omr-backdrop" aria-label="답안표 닫기" onClick={() => setSheetOpen(false)} />}
      <aside className="qb-exam-panel qb-exam-attempt-side" id="qb-exam-omr-drawer" data-open={sheetOpen || undefined}
        onKeyDown={event => event.key === "Escape" && sheetOpen && setSheetOpen(false)}>
        <button type="button" ref={drawerClose} className="qb-exam-icon-only qb-exam-omr-close" aria-label="답안표 닫기" onClick={() => setSheetOpen(false)}><X size={18} /></button>
        <ScanSheet questions={exam.questions} answers={answers} flags={flags} current={current} navigate={navigate} pdf={pdf} checked={oneByOne ? checked : undefined} navigationDisabled={checkingEssay} />
        {!pdf && <div className="qb-exam-omr-pdf"><PdfLinks endpoint={endpoint} attemptId={attempt.id} /></div>}
        <div className="qb-exam-save-line">
          <span role="status">{!autosave && status === "저장 대기" ? "저장 안 됨 · 임시저장(Ctrl+S)" : status}</span>
          {status === "저장 실패" && <button type="button" className="qb-exam-back" onClick={persist}>다시 저장</button>}
          <label className="qb-exam-autosave" title={autosave ? "답안은 바로, 필기는 5초마다 계정에 저장해요" : "임시저장을 누르거나 제출할 때만 저장해요"}>
            <input type="checkbox" role="switch" checked={autosave} onChange={event => chooseAutosave(event.target.checked)} /> 자동저장
          </label>
        </div>
      </aside>
  </>;

  const screen = <PassageToolsContext value={passageTools}><div className="qb-exam-workspace">
    <header className="qb-exam-page-heading qb-exam-attempt-bar" ref={bar}>
      <div className="qb-exam-attempt-title"><button type="button" className="qb-exam-back" onClick={back} disabled={submitting || checkingEssay}><ArrowLeft size={16} /> 나가기</button><h2 title={exam.title}>{exam.title}</h2><p>{exam.subjectLabel || exam.subject} · {oneByOne
        ? `한 문제씩 풀기 · ${exam.questions.length - unchecked.length}/${exam.questions.length} 채점 · ${rightCount}문항 맞힘`
        : `${exam.questions.length}문항 · ${exam.questions.length - unanswered}/${exam.questions.length} 답함`}</p></div>
      <div className="qb-exam-attempt-header-actions">
        <span className={`qb-exam-timer${seconds !== null && seconds <= 60 ? " qb-exam-timer-low" : seconds !== null && seconds <= 300 ? " qb-exam-timer-warn" : ""}`} key={seconds !== null && seconds <= 60 ? "low" : seconds !== null && seconds <= 300 ? "warn" : "normal"}><Clock3 size={17} aria-hidden="true" /><span>{seconds === null ? attempt.expiresAt ? "남은 시간 확인 중" : "제한 없음" : elapsedText(seconds)}</span></span>
        <span className="qb-visually-hidden" aria-live="assertive">{timeNotice}</span>
        {!pdf && <PdfLinks endpoint={endpoint} attemptId={attempt.id} />}
        {touch && fullscreen.supported && <button type="button" className="qb-exam-button qb-exam-icon-button qb-exam-fullscreen" aria-pressed={fullscreen.active}
          aria-label={fullscreen.active ? "전체 화면 끝내기" : "전체 화면으로 풀기"} title={fullscreen.active ? "전체 화면 끝내기" : "전체 화면으로 풀기"} onClick={fullscreen.toggle}>
          {fullscreen.active ? <Minimize size={17} /> : <Maximize size={17} />}</button>}
        <button type="button" className="qb-exam-button qb-exam-reset-button" disabled={submitting || checkingEssay || resetting || restarting} aria-expanded={resetConfirm} aria-controls="qb-exam-reset-confirm"
          onClick={() => { setConfirm(false); setSheetOpen(false); setResetConfirm(open => !open); }}
          title="답안을 지우고 다시 풀거나, 이 응시를 제출하고 새로 응시해요" aria-label="풀이 초기화"><ListRestart size={16} aria-hidden="true" /><span className="qb-exam-save-label">풀이 초기화</span></button>
        <button type="button" className="qb-exam-button qb-exam-save-button" disabled={submitting || savingNow || resetting || restarting} onClick={saveNow}
          data-pending={!autosave && status === "저장 대기" ? "" : undefined}
          aria-keyshortcuts="Control+S" title={autosave ? "지금까지 푼 답안과 필기를 계정에 저장해요 (Ctrl+S)" : "자동저장이 꺼져 있어요. 눌러야 답안과 필기를 계정에 저장해요 (Ctrl+S)"}
          aria-label={savingNow ? "임시저장 중" : !autosave && status === "저장 대기" ? "임시저장, 저장 안 한 답안 있음" : "임시저장"}><Save size={16} /><span className="qb-exam-save-label">{savingNow ? "저장 중…" : "임시저장"}</span></button>
        <button type="button" className="qb-exam-button qb-exam-omr-toggle" aria-expanded={sheetOpen} aria-controls="qb-exam-omr-drawer"
          aria-label={`답안표 열기, ${exam.questions.length - unanswered}/${exam.questions.length} 답함`} onClick={() => setSheetOpen(open => !open)}>
          <ClipboardList size={17} aria-hidden="true" /><span>답안표</span><small>{exam.questions.length - unanswered}/{exam.questions.length}</small></button>
        <button type="button" className="qb-exam-button qb-exam-primary" disabled={submitting || checkingEssay} onClick={() => { setResetConfirm(false); setSheetOpen(false); setConfirm(true); }}>{oneByOne ? "끝내기" : "답안 제출"}</button>
      </div>
    </header>
    {error && <p role="alert" className="qb-exam-error">{error}</p>}
    <p className={`qb-exam-saved-note${savedNote ? savedNote.ok ? " qb-exam-saved-ok" : " qb-exam-saved-fail" : ""}`} role="status">{savedNote?.text}</p>
    {resetConfirm && <section id="qb-exam-reset-confirm" className="qb-exam-confirm qb-exam-restart qb-exam-panel qb-reveal" role="alertdialog" aria-labelledby="exam-reset-title"
      onKeyDown={event => event.key === "Escape" && !resetting && !restarting && setResetConfirm(false)}>
      <div className="qb-exam-restart-head">
        <h3 id="exam-reset-title" ref={resetHeading} tabIndex={-1}>풀이를 초기화할까요?</h3>
        <button type="button" className="qb-exam-button" disabled={resetting || restarting} onClick={() => setResetConfirm(false)}>계속 풀기</button>
      </div>
      <div className="qb-exam-restart-options">
        <div className="qb-exam-restart-option" aria-labelledby="exam-restart-new" aria-describedby="exam-restart-new-text">
          <h4 id="exam-restart-new"><RotateCcw size={15} aria-hidden="true" /> 새로 응시하기</h4>
          <p id="exam-restart-new-text">
            지금 응시는 지금까지 쓴 답으로 제출해 끝내고, 새 응시를 빈 시험지로 시작해요.
            {attempt.expiresAt ? " 제한 시간도 처음부터 다시 시작해요." : ""}
            {attempt.newAttempts > 0 ? ` 응시 기회가 ${attempt.newAttempts}번 남아 있어요.` : ""}
          </p>
          {restartable
            ? <button type="button" className="qb-exam-button qb-exam-primary" disabled={resetting || restarting} onClick={restart}>{restarting ? "새 응시 시작하는 중…" : "제출하고 새로 응시"}</button>
            : <p className="qb-exam-restart-note">응시 기회를 모두 써서 새로 응시할 수 없어요.</p>}
        </div>
        <div className="qb-exam-restart-option" aria-labelledby="exam-restart-clear" aria-describedby="exam-restart-clear-text">
          <h4 id="exam-restart-clear"><ListRestart size={15} aria-hidden="true" /> 이 응시에서 지우고 다시 풀기</h4>
          <p id="exam-restart-clear-text">
            답안, 필기·형광펜, 메모, 다시 볼 문항 표시를 모두 지워요. 제출하지 않고 이 응시 안에서 다시 풀어요.
            {attempt.expiresAt ? " 남은 시간은 그대로 흘러가요." : ""}
            {oneByOne && Object.keys(checked).length ? ` 이미 채점한 ${Object.keys(checked).length}문항은 그대로 남아요.` : ""}
            {" "}지운 내용은 되돌릴 수 없어요.
          </p>
          <button type="button" className="qb-exam-button qb-exam-danger" disabled={resetting || restarting} onClick={reset}>{resetting ? "지우는 중…" : "모두 지우고 다시 풀기"}</button>
        </div>
      </div>
    </section>}
    {confirm && <section className="qb-exam-confirm qb-exam-panel qb-reveal" role="alertdialog" aria-labelledby="exam-submit-title" aria-describedby="exam-submit-description" onKeyDown={event => event.key === "Escape" && !submitting && setConfirm(false)}>
      <div>
        <h3 id="exam-submit-title" ref={confirmHeading} tabIndex={-1}>{oneByOne ? "끝내고 결과를 볼까요?" : "답안을 제출할까요?"}</h3>
        <p id="exam-submit-description">{oneByOne
          ? unchecked.length ? `아직 채점하지 않은 문항이 ${unchecked.length}개 있어요. 끝내면 함께 채점합니다.` : "모든 문항을 채점했어요."
          : `${unanswered ? `미응답 문항이 ${unanswered}개 있습니다.` : "모든 문항에 답했습니다."} 제출 후에는 답안을 변경할 수 없습니다.`}
          {" 필기와 메모는 선생님이 채점할 때 함께 볼 수 있어요."}</p>
        {[oneByOne ? ["채점 안 함", item => !Object.hasOwn(checked, item.id)] : ["미응답", item => !hasAnswer(answers[item.id])], ["다시 볼 문항", item => flags.includes(item.id)]].map(([label, test]) => {
          const items = exam.questions.map((item, index) => ({item, index})).filter(({item}) => test(item));
          return items.length > 0 && <div className="qb-exam-confirm-jump" key={label}>
            <span>{label}</span>
            {items.map(({item, index}) => <button type="button" key={item.id} className="qb-exam-jump" disabled={submitting} aria-label={`${label} 문항 ${questionNumber(item, index)}로 이동`} onClick={() => jumpTo(index)}>{questionNumber(item, index)}</button>)}
          </div>;
        })}
      </div>
      <div className="qb-exam-inline-actions"><button type="button" className="qb-exam-button" disabled={submitting} onClick={() => setConfirm(false)}>계속 풀기</button><button type="button" className="qb-exam-button qb-exam-primary" disabled={submitting} onClick={submit}>{submitting ? "제출 중…" : oneByOne ? "끝내기" : "제출하기"}</button></div>
    </section>}
    <div className={`qb-exam-attempt-layout${pdf ? " qb-exam-pdf-layout" : ""}`}>
      {pdf ? <>
        <ExamPdfViewer url={examPdfUrl(endpoint, "question", attempt.id)} requestedPage={question.page} jumpKey={question.id} annotationKey={attempt.id} controlRef={pdfNotes} />
        <div className="qb-exam-pdf-responses">{responses}</div>
      </> : responses}
    </div>
  </div></PassageToolsContext>;
  // Checked questions may be asked about, from the button beside their explanation.
  return oneByOne
    ? <AiAssistantProvider exam={exam} attempt={attempt} endpoint={endpoint} grades={checked} askable={Object.keys(checked)} launcher={false}>{screen}</AiAssistantProvider>
    : screen;
}
