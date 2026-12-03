"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Clock3, Flag, RotateCcw} from "lucide-react";
import {useUnsavedWarning} from "./workspaceNavigation.js";
import ExamPdfViewer from "./ExamPdfViewer.jsx";
import {AnswerText, CountUp, ExamText, NUMBERS, PdfLinks, QuestionBody, TYPES, examPdfUrl, method, questionNumber} from "./examPresentation";

const hasAnswer = answer => Array.isArray(answer) ? answer.length > 0 : Boolean(answer?.trim());

function ChoiceInput({question, answer, setAnswer, pdf}) {
  const multiple = question.type === "multiple";
  const inline = Boolean(question.inlineChoices);
  return <fieldset className={"qb-exam-attempt-choices" + (inline ? " qb-exam-attempt-choices-inline" : "")}>
    <legend>{inline ? multiple ? "본문에 표시된 번호 중 해당하는 것을 모두 고르세요." : "본문에 표시된 번호 중 답을 고르세요." : multiple ? "해당하는 선택지를 모두 고르세요." : "답안 하나를 고르세요."}</legend>
    {question.choices.map((choice, index) => <label key={index} className={answer?.includes(index) ? "qb-exam-choice-selected" : ""}>
      <input
        aria-label={inline || !choice ? `${index + 1}번` : `${index + 1}번 ${choice}`}
        type={multiple ? "checkbox" : "radio"}
        checked={Boolean(answer?.includes(index))}
        name={multiple ? undefined : `answer-${question.id}`}
        onChange={() => setAnswer(multiple ? answer?.includes(index) ? answer.filter(value => value !== index) : [...(answer ?? []), index].sort((a, b) => a - b) : [index])}
      />
      <span>{NUMBERS[index] ?? index + 1}</span>{!inline && choice && (!pdf || ![NUMBERS[index], String(index + 1), `${index + 1}번`].includes(choice)) && <ExamText>{choice}</ExamText>}
    </label>)}
  </fieldset>;
}

function AnswerInput({question, answer, setAnswer, pdf}) {
  if (["single", "multiple"].includes(question.type)) return <ChoiceInput question={question} answer={answer} setAnswer={setAnswer} pdf={pdf} />;
  if (question.type === "short") return <label className="qb-exam-field">답안<input autoComplete="off" placeholder="답을 입력하세요" value={answer ?? ""} onChange={e => setAnswer(e.target.value)} /></label>;
  if (question.type === "code") return <label className="qb-exam-field">{pdf ? "코드 답안" : "JavaScript 답안"}
    <textarea className="qb-exam-code-input" spellCheck="false" rows="12" placeholder={pdf ? "원본 문항의 언어로 코드를 입력하세요." : "function solve(input) {\n  \n}"} value={answer ?? ""} onChange={e => setAnswer(e.target.value)} />
  </label>;
  return <label className="qb-exam-field">서술형 답안<textarea rows="9" placeholder="답과 풀이를 작성하세요" value={answer ?? ""} onChange={e => setAnswer(e.target.value)} /></label>;
}

function elapsedText(seconds) {
  const padded = n => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  return h ? `${padded(h)}:${padded(m)}:${padded(s)}` : `${padded(m)}:${padded(s)}`;
}

function ScanSheet({questions, answers, flags, current, navigate}) {
  return <section aria-label="답안표" className="qb-exam-omr">
    <div className="qb-exam-subhead"><h3>OMR 답안표</h3><span>{questions.filter(item => hasAnswer(answers[item.id])).length} / {questions.length}</span></div>
    <p><kbd>←</kbd> <kbd>→</kbd> 문항 이동 · <kbd>1</kbd>–<kbd>9</kbd> 보기 선택 · <kbd>F</kbd> 표시</p>
    <div className="qb-exam-omr-list">
      {questions.map((question, index) => <button type="button" key={question.id} className={index === current ? "qb-exam-omr-current" : ""} aria-current={index === current ? "step" : undefined} onClick={() => navigate(index)}>
        <strong>{questionNumber(question, index)}{flags.includes(question.id) && <Flag size={13} className="qb-exam-flag" aria-label="다시 볼 문항" />}</strong>
        {["single", "multiple"].includes(question.type) ? <span className="qb-exam-bubbles">{question.choices.map((_, choice) => <span className={answers[question.id]?.includes(choice) ? "qb-exam-bubble-on" : ""} key={choice}>{choice + 1}</span>)}</span> : <span className="qb-exam-written-indicator">{hasAnswer(answers[question.id]) ? <><Check size={14} /> 작성함</> : "미작성"}</span>}
      </button>)}
    </div>
  </section>;
}

export function AttemptReview({exam, attempt, endpoint, onBack}) {
  const [mistakes, setMistakes] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const grades = attempt.grades ?? {};
  const visible = attempt.resultsVisible;
  const isMissed = question => Number.isFinite(grades[question.id]?.score) && grades[question.id].score < question.points;
  const missedCount = exam.questions.filter(isMissed).length;
  const scored = attempt.score != null;
  return <div className="qb-exam-workspace">
    <header className="qb-exam-page-heading">
      <div><button type="button" className="qb-exam-back" onClick={onBack}><ArrowLeft size={16} /> 시험 상세</button><h2>{exam.title}</h2><p>{visible ? "응시 결과" : "답안이 제출되었습니다"}</p></div>
      <div className="qb-exam-stack">
        {visible && scored && <div className="qb-exam-score"><strong><CountUp value={attempt.score} /></strong><span>/ {attempt.maxScore}점</span></div>}
        {visible && exam.format === "pdf" && endpoint && <PdfLinks exam={exam} results endpoint={endpoint} attemptId={attempt.id} />}
      </div>
    </header>
    {visible && exam.format === "pdf" && endpoint && exam.documents?.question && <>
      <button type="button" className="qb-exam-button" aria-expanded={showOriginal} onClick={() => setShowOriginal(value => !value)}>
        {showOriginal ? "문제지와 필기 닫기" : "문제지와 필기 보기"}
      </button>
      {showOriginal && <ExamPdfViewer url={examPdfUrl(endpoint, "question", attempt.id)} annotationKey={attempt.id} />}
    </>}
    {!visible ? <section className="qb-exam-panel qb-exam-empty"><h3>결과 공개 대기 중</h3><p>선생님이 설정한 공개 시점에 정답과 해설을 볼 수 있습니다.</p></section> : <>
      <div className="qb-exam-tabs" aria-label="결과 보기">
        <button type="button" aria-pressed={!mistakes} onClick={() => setMistakes(false)}>전체 문항</button>
        <button type="button" aria-pressed={mistakes} onClick={() => setMistakes(true)}>오답노트 {missedCount}</button>
      </div>
      <section className="qb-exam-review-list">
        {mistakes && missedCount === 0 && <div className="qb-exam-panel qb-exam-empty"><h3>오답노트에 문항이 없습니다</h3><p>채점에서 감점된 문항이 여기에 표시됩니다.</p></div>}
        {exam.questions.map((question, index) => ({question, index})).filter(({question}) => !mistakes || isMissed(question)).map(({question, index}) => {
          const grade = grades[question.id];
          const completed = Number.isFinite(grade?.score);
          return <article className="qb-exam-panel qb-exam-review" key={question.id}>
            <div className="qb-exam-subhead"><h3>문항 {questionNumber(question, index)}</h3><span className={isMissed(question) ? "qb-exam-tag qb-exam-tag-danger" : "qb-exam-tag"}>{completed ? `${grade.score} / ${question.points}점` : "채점 대기"}</span></div>
            <QuestionBody question={question} passage={exam.passages.find(passage => passage.id === question.passageId)} />
            <dl>
              <div><dt>내 답안</dt><dd><AnswerText question={question} answer={attempt.answers?.[question.id]} /></dd></div>
              {question.correct?.length > 0 && <div><dt>정답</dt><dd>{question.type === "short" ? <ExamText>{question.correct.join(" 또는 ")}</ExamText> : <AnswerText question={question} answer={question.correct} />}</dd></div>}
              {question.explanation && <div><dt>해설</dt><dd><ExamText>{question.explanation}</ExamText></dd></div>}
              {grade?.feedback && <div><dt>피드백</dt><dd><ExamText>{grade.feedback}</ExamText></dd></div>}
            </dl>
          </article>;
        })}
      </section>
    </>}
  </div>;
}

export default function ExamAttempt({exam, attempt, api, endpoint, onBack}) {
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState(attempt.answers ?? {});
  const [status, setStatus] = useState("저장 완료");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [review, setReview] = useState(null);
  const [seconds, setSeconds] = useState(null);
  const [flags, setFlags] = useState(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(`qb:attempt-flags:${attempt.id}`));
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  });
  const answersRef = useRef(answers);
  const revision = useRef(0);
  const savedRevision = useRef(0);
  const saving = useRef(Promise.resolve());
  const finalizing = useRef(false);
  const timerEnded = useRef(false);
  const heading = useRef(null);
  const confirmHeading = useRef(null);
  const [timeNotice, setTimeNotice] = useState("");
  const answerEndpoint = `${endpoint}/attempts/${attempt.id}`;
  const question = exam.questions[current];
  const unanswered = exam.questions.filter(item => !hasAnswer(answers[item.id])).length;
  const nearDeadline = seconds !== null && seconds <= 3;
  useUnsavedWarning("아직 저장되지 않은 답안이 있습니다. 시험 화면을 나갈까요?", !review && status !== "저장 완료");

  useEffect(() => {
    try {
      if (review) sessionStorage.removeItem(`qb:attempt-flags:${attempt.id}`);
      else sessionStorage.setItem(`qb:attempt-flags:${attempt.id}`, JSON.stringify(flags));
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
      } catch {
        setStatus("저장 실패");
      }
    };
    saving.current = saving.current.then(save);
    return saving.current;
  }, [answerEndpoint, api]);

  function setAnswer(value) {
    if (finalizing.current) return;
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
      const result = await api(`${answerEndpoint}/submit`, method("POST", {answers: answersRef.current}));
      savedRevision.current = revision.current;
      setReview(result);
      setConfirm(false);
    } catch (failure) {
      setError(failure.message || "제출에 실패했습니다. 다시 시도해 주세요.");
      finalizing.current = false;
    } finally {
      setSubmitting(false);
    }
  }, [answerEndpoint, api]);

  useEffect(() => {
    if (savedRevision.current === revision.current || review) return;
    const handle = window.setTimeout(persist, nearDeadline ? 0 : 650);
    return () => window.clearTimeout(handle);
  }, [answers, persist, review, nearDeadline]);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (confirm) confirmHeading.current?.focus();
  }, [confirm]);

  // Focus mode: while answering, the app chrome (sidebar, class header, tabs) steps
  // aside so the questions, timer and submit button own the whole screen.
  useEffect(() => {
    if (review) return;
    const root = document.documentElement;
    root.dataset.qbFocus = "exam";
    window.scrollTo(0, 0);
    return () => { delete root.dataset.qbFocus; };
  }, [review]);

  useEffect(() => {
    if (!attempt.expiresAt || review) return;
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
  }, [attempt.expiresAt, attempt.serverNow, review, submit]);

  useEffect(() => {
    if (review) return;
    function onVisibility() {
      if (document.visibilityState === "hidden") persist();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [persist, review]);

  function navigate(index) {
    setCurrent(Math.max(0, Math.min(exam.questions.length - 1, index)));
    heading.current?.focus();
  }

  function jumpTo(index) {
    setConfirm(false);
    navigate(index);
  }

  function toggleFlag() {
    setFlags(current => current.includes(question.id) ? current.filter(id => id !== question.id) : [...current, question.id]);
  }

  function keyboard(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || confirm || submitting || event.target.closest?.(".qb-exam-pdf-view")) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      persist();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest("textarea, input, select, button, a, [contenteditable]")) return;
    if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      toggleFlag();
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      navigate(current + (event.key === "ArrowLeft" ? -1 : 1));
    }
    const choice = Number(event.key) - 1;
    if (["single", "multiple"].includes(question.type) && /^\d$/.test(event.key) && choice >= 0 && choice < question.choices.length) {
      const previous = answers[question.id] ?? [];
      setAnswer(question.type === "multiple" ? previous.includes(choice) ? previous.filter(value => value !== choice) : [...previous, choice].sort((a, b) => a - b) : [choice]);
    }
  }

  async function back() {
    await persist();
    if (savedRevision.current === revision.current || window.confirm("저장되지 않은 답안이 있습니다. 시험 화면을 나갈까요?")) onBack();
  }

  if (review) return <AttemptReview exam={review.exam} attempt={review.attempt} endpoint={endpoint} onBack={onBack} />;
  if (!question) return <div className="qb-exam-panel"><p>시험에 문항이 없습니다.</p><button type="button" className="qb-exam-button" onClick={onBack}>시험 상세로 돌아가기</button></div>;

  const pdf = exam.format === "pdf";
  const responses = <>
      <section className="qb-exam-panel qb-exam-attempt-paper">
        <div className="qb-exam-subhead">
          <h3 tabIndex="-1" ref={heading}>문항 {questionNumber(question, current)}</h3>
          <div className="qb-exam-inline-actions">
            <span className="qb-exam-tag">{TYPES[question.type]} · {question.points}점</span>
            <button type="button" className="qb-exam-button qb-exam-flag-button" aria-pressed={flags.includes(question.id)}
              aria-keyshortcuts="F" onClick={toggleFlag}><Flag size={15} /> 다시 볼 문항</button>
          </div>
        </div>
        <div className="qb-exam-question-body" key={question.id}>
          <QuestionBody question={question} passage={exam.passages.find(passage => passage.id === question.passageId)} annotationKey={attempt.id} />
          <fieldset className="qb-exam-answer-field" disabled={submitting}>
            <AnswerInput question={question} answer={answers[question.id]} setAnswer={setAnswer} pdf={pdf} />
            {hasAnswer(answers[question.id]) && <button type="button" className="qb-exam-back" onClick={() => setAnswer(["single", "multiple"].includes(question.type) ? [] : "")}><RotateCcw size={14} /> 답안 지우기</button>}
          </fieldset>
        </div>
        <div className="qb-exam-attempt-nav">
          <button type="button" className="qb-exam-button" disabled={current === 0} onClick={() => navigate(current - 1)}><ChevronLeft size={17} /> 이전 문항</button>
          {current === exam.questions.length - 1 ?
            <button type="button" className="qb-exam-button qb-exam-primary" disabled={submitting} onClick={() => setConfirm(true)}>제출하기 <ArrowRight size={17} /></button> :
            <button type="button" className="qb-exam-button" onClick={() => navigate(current + 1)}>다음 문항 <ChevronRight size={17} /></button>}
        </div>
      </section>
      <aside className="qb-exam-panel qb-exam-attempt-side">
        <ScanSheet questions={exam.questions} answers={answers} flags={flags} current={current} navigate={navigate} />
        <div className="qb-exam-save-line"><span role="status">{status}</span>{status === "저장 실패" && <button type="button" className="qb-exam-back" onClick={persist}>다시 저장</button>}</div>
      </aside>
  </>;

  return <div className="qb-exam-workspace" onKeyDown={keyboard}>
    <header className="qb-exam-page-heading qb-exam-attempt-bar">
      <div><button type="button" className="qb-exam-back" onClick={back} disabled={submitting}><ArrowLeft size={16} /> 나가기</button><h2>{exam.title}</h2><p>{exam.subjectLabel || exam.subject} · {exam.questions.length}문항 · {exam.questions.length - unanswered}/{exam.questions.length} 답함</p></div>
      <div className="qb-exam-attempt-header-actions">
        <span className={`qb-exam-timer${seconds !== null && seconds <= 60 ? " qb-exam-timer-low" : seconds !== null && seconds <= 300 ? " qb-exam-timer-warn" : ""}`} key={seconds !== null && seconds <= 60 ? "low" : seconds !== null && seconds <= 300 ? "warn" : "normal"}><Clock3 size={17} /> {seconds === null ? attempt.expiresAt ? "남은 시간 확인 중" : "제한 없음" : elapsedText(seconds)}</span>
        <span className="qb-visually-hidden" aria-live="assertive">{timeNotice}</span>
        {!pdf && <PdfLinks endpoint={endpoint} attemptId={attempt.id} />}
        <button type="button" className="qb-exam-button qb-exam-primary" disabled={submitting} onClick={() => setConfirm(true)}>답안 제출</button>
      </div>
    </header>
    {error && <p role="alert" className="qb-exam-error">{error}</p>}
    {confirm && <section className="qb-exam-confirm qb-exam-panel qb-reveal" role="alertdialog" aria-labelledby="exam-submit-title" aria-describedby="exam-submit-description" onKeyDown={event => event.key === "Escape" && !submitting && setConfirm(false)}>
      <div>
        <h3 id="exam-submit-title" ref={confirmHeading} tabIndex={-1}>답안을 제출할까요?</h3>
        <p id="exam-submit-description">{unanswered ? `미응답 문항이 ${unanswered}개 있습니다.` : "모든 문항에 답했습니다."} 제출 후에는 답안을 변경할 수 없습니다.</p>
        {[["미응답", item => !hasAnswer(answers[item.id])], ["다시 볼 문항", item => flags.includes(item.id)]].map(([label, test]) => {
          const items = exam.questions.map((item, index) => ({item, index})).filter(({item}) => test(item));
          return items.length > 0 && <div className="qb-exam-confirm-jump" key={label}>
            <span>{label}</span>
            {items.map(({item, index}) => <button type="button" key={item.id} className="qb-exam-jump" disabled={submitting} aria-label={`${label} 문항 ${questionNumber(item, index)}로 이동`} onClick={() => jumpTo(index)}>{questionNumber(item, index)}</button>)}
          </div>;
        })}
      </div>
      <div className="qb-exam-inline-actions"><button type="button" className="qb-exam-button" disabled={submitting} onClick={() => setConfirm(false)}>계속 풀기</button><button type="button" className="qb-exam-button qb-exam-primary" disabled={submitting} onClick={submit}>{submitting ? "제출 중…" : "제출하기"}</button></div>
    </section>}
    <div className={`qb-exam-attempt-layout${pdf ? " qb-exam-pdf-layout" : ""}`}>
      {pdf ? <>
        <ExamPdfViewer url={examPdfUrl(endpoint, "question", attempt.id)} requestedPage={question.page} jumpKey={question.id} annotationKey={attempt.id} />
        <div className="qb-exam-pdf-responses">{responses}</div>
      </> : responses}
    </div>
  </div>;
}
