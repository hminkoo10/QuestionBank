"use client";

import {useCallback, useEffect, useId, useRef, useState} from "react";
import {ArrowLeft, ArrowRight, ArrowUpDown, CalendarDays, CircleAlert, ClipboardList, Clock3, Copy, Download, FileText, ListChecks, NotebookPen, Plus, RefreshCw, RotateCcw, Search, Sparkles, Trash2} from "lucide-react";
import ExamAttempt, {AttemptReview, GradedQuestionNumber, ReviewedQuestion, useReviewNotes} from "./ExamAttempt";
import ExamAiGradingStatus from "./ExamAiGradingStatus.jsx";
import ExamEditor from "./ExamEditor";
import ExamPdfViewer from "./ExamPdfViewer.jsx";
import MotionSkeleton from "./MotionSkeleton.jsx";
import ReorderList from "./ReorderList.jsx";
import {ExamText, PdfLinks, RELEASES, SUBJECTS, TYPES, dateText, examPdfUrl, method, passageInstruction, plainPreview, questionNumber, repeatedInlinePassageId, shortDateText} from "./examPresentation";
import {readRoute, useHistoryNavigation, useStartingRoute, writeRoute} from "./urlState.js";
import {allowsOneByOne, attemptLimit, isPdfOnlyExam, isPractice} from "../lib/exam-modes.js";
import {gradingStatus, hasReportedScore, hasPendingGrading, useGradePolling} from "./examGrading.js";
import "./exams.css";

const classBase = classroom => `/api/classes/${classroom.id}/exams`;
const attemptStudent = attempt => attempt.studentName || attempt.userName || attempt.name || attempt.username || "응시자";

function examState(exam) {
  if (!exam.publishedAt) return ["draft", "초안"];
  const now = Date.now();
  if (exam.publishedPdfOnly ?? isPdfOnlyExam(exam)) {
    return exam.settings.opensAt && Date.parse(exam.settings.opensAt) > now
      ? ["soon", "공개 예정"] : ["open", "열람 가능"];
  }
  if (exam.settings.closesAt && new Date(exam.settings.closesAt).getTime() <= now) return ["closed", "종료"];
  if (exam.settings.opensAt && new Date(exam.settings.opensAt).getTime() > now) return ["soon", "예정"];
  return ["open", "응시 가능"];
}

function Stat({label, children}) {
  return <div className="qb-exam-stat"><dt>{label}</dt><dd>{children}</dd></div>;
}

function scheduleText(exam, state) {
  const pdfOnly = exam.publishedPdfOnly ?? isPdfOnlyExam(exam);
  if (state === "soon" && exam.settings.opensAt) return `${shortDateText(exam.settings.opensAt)} ${pdfOnly ? "공개" : "시작"}`;
  if (pdfOnly) return "";
  if (exam.settings.closesAt) return `${shortDateText(exam.settings.closesAt)} ${state === "closed" ? "종료" : "마감"}`;
  return "";
}

// What the viewer most needs from a list row: their own result as a student,
// or how many students have submitted (and what still needs grading) as a teacher.
function ExamProgress({exam, state, teacher, studentCount}) {
  const progress = exam.progress;
  const practice = isPractice(exam.settings);
  if (teacher) {
    if (state === "draft" || state === "soon") return null;
    // Practice exams count students who tried and every submission; their essays are self-checked,
    // so there is no grading alert (teachers can still review any attempt from the results).
    if (practice) return <span className="qb-exam-progress">
      <span><strong>{progress?.submitted ?? 0}</strong>/{studentCount ?? 0}명 풀어 봄</span>
      <small>총 {progress?.attempts ?? 0}회 제출{progress?.inProgress > 0 ? ` · ${progress.inProgress}명 푸는 중` : ""}</small>
    </span>;
    return <span className="qb-exam-progress">
      <span><strong>{progress?.submitted ?? 0}</strong>/{studentCount ?? 0}명 제출</span>
      {progress?.toGrade > 0 && <span className="qb-exam-tag qb-exam-progress-alert">채점 대기 {progress.toGrade}</span>}
      {progress?.inProgress > 0 && <small>{progress.inProgress}명 응시 중</small>}
    </span>;
  }
  if (practice) {
    if (!progress) {
      if (state === "open") return <span className="qb-exam-progress"><span className="qb-exam-tag qb-exam-progress-todo">풀어 보기</span></span>;
      return state === "closed" ? <span className="qb-exam-progress"><small>풀지 않음</small></span> : null;
    }
    if (progress.status === "active") return <span className="qb-exam-progress"><span className="qb-exam-tag qb-exam-progress-todo">푸는 중</span><small>{progress.attempts}회째</small></span>;
    const best = progress.bestScore ?? (hasReportedScore(progress) ? progress.score : null);
    return <span className="qb-exam-progress">
      <span className="qb-exam-progress-score">{best == null ? <small>{gradingStatus(progress) || "제출 완료"}</small> : <><small>최고 </small><strong>{best}</strong>/{progress.maxScore}점</>}</span>
      <small>{best != null && progress.codeGrading ? "최근 코드 자동 채점 중 · " : hasReportedScore(progress) && progress.attempts > 1 ? `최근 ${progress.score}점 · ` : ""}{progress.attempts}회 풀이</small>
    </span>;
  }
  if (!progress) {
    if (state === "open") return <span className="qb-exam-progress"><span className="qb-exam-tag qb-exam-progress-todo">미응시</span></span>;
    if (state === "closed") return <span className="qb-exam-progress"><small>응시하지 않음</small></span>;
    return null;
  }
  const attempts = <small>{progress.attempts}/{exam.settings.maxAttempts}회 응시</small>;
  if (progress.status === "active") return <span className="qb-exam-progress"><span className="qb-exam-tag qb-exam-progress-todo">응시 중</span>{attempts}</span>;
  if (progress.status === "expired") return <span className="qb-exam-progress"><span className="qb-exam-tag">시간 종료</span>{attempts}</span>;
  if (progress.codeGrading) return <span className="qb-exam-progress"><span className="qb-exam-tag qb-exam-progress-todo">{gradingStatus(progress)}</span>{attempts}</span>;
  if (progress.resultsVisible && hasReportedScore(progress)) {
    return <span className="qb-exam-progress">
      <span className="qb-exam-progress-score"><strong>{progress.score}</strong>/{progress.maxScore}점</span>
      {progress.status === "submitted" ? <small>서술형 채점 중</small> : attempts}
    </span>;
  }
  return <span className="qb-exam-progress"><span className="qb-exam-tag qb-exam-state-open">제출 완료</span><small>결과 공개 전</small></span>;
}

// 게시한 선생님, or for the teachers the one who wrote a draft.
function peopleText(exam) {
  if (exam.publishedAt) return exam.publishedBy ? `게시 ${exam.publishedBy}` : null;
  return exam.authorName ? `작성 ${exam.authorName}` : null;
}

function PracticeTag() {
  return <span className="qb-exam-tag qb-exam-tag-practice" title="횟수 제한 없이 풀고 제출 즉시 결과를 보는 모의시험">모의시험</span>;
}

function ExamCard({exam, teacher, studentCount, onClick, busy, index}) {
  const [state, label] = examState(exam);
  const pdfOnly = exam.publishedPdfOnly ?? isPdfOnlyExam(exam);
  const practice = !pdfOnly && isPractice(exam.settings);
  const count = exam.questionCount ?? exam.questions?.length;
  const schedule = scheduleText(exam, state);
  const details = [exam.subjectLabel || exam.subject, pdfOnly ? "PDF 열람용" : Number.isFinite(count) && `${count}문항`, !pdfOnly && exam.settings.durationMinutes && `${exam.settings.durationMinutes}분`, practice && "횟수 제한 없음", peopleText(exam)].filter(Boolean).join(" · ");
  const Icon = practice ? NotebookPen : FileText;
  return <button type="button" className={`qb-exam-card${practice ? " qb-exam-card-practice" : ""}`} onClick={onClick} aria-busy={busy || undefined} style={{"--i": Math.min(index ?? 0, 12)}}>
    <div className="qb-exam-card-icon"><Icon size={20} strokeWidth="1.75" /></div>
    <div className="qb-exam-card-main"><div className="qb-exam-card-title"><h3>{exam.title}</h3>{practice && <PracticeTag />}<span className={`qb-exam-tag qb-exam-state-${state}`}>{label}</span></div>
      <p>{details}{schedule && <span className={`qb-exam-card-schedule qb-exam-schedule-${state}`}><CalendarDays size={13} aria-hidden="true" />{schedule}</span>}</p>
    </div>
    {!pdfOnly && <ExamProgress exam={exam} state={state} teacher={teacher} studentCount={studentCount} />}
    <ArrowRight className="qb-exam-card-arrow" size={18} aria-hidden="true" />
  </button>;
}

// A row of 순서 바꾸기: the exam with what tells it apart, and whether students see it.
function orderItem(exam) {
  const [state, label] = examState(exam);
  const pdfOnly = exam.publishedPdfOnly ?? isPdfOnlyExam(exam);
  const practice = !pdfOnly && isPractice(exam.settings);
  const count = exam.questionCount ?? exam.questions?.length;
  const Icon = practice ? NotebookPen : FileText;
  return {
    id: exam.id, title: exam.title, icon: <Icon size={17} />,
    detail: [exam.subjectLabel || exam.subject, pdfOnly ? "PDF 열람용" : Number.isFinite(count) && `${count}문항`, practice && "모의시험"].filter(Boolean).join(" · "),
    tag: {label, tone: state === "draft" ? undefined : "live"},
  };
}

function ExamIndex({exams, studentCount, teacher, loading, opening, refresh, onOpen, onCreate, onReorder}) {
  const [subject, setSubject] = useState("");
  const [search, setSearch] = useState("");
  const [arranging, setArranging] = useState(false);
  const heading = <header className="qb-exam-page-heading">
    <div><h2>시험</h2><p>{teacher ? "온라인 시험을 만들고 시험지와 응시 결과를 관리합니다." : "응시할 시험과 제출한 결과를 확인합니다."}</p></div>
    {teacher && !arranging && <button className="qb-exam-button qb-exam-primary" onClick={onCreate} type="button"><Plus size={17} /> 시험 만들기</button>}
  </header>;
  if (arranging) return <>
    {heading}
    <ReorderList items={exams.map(orderItem)} noun="시험" onCancel={() => setArranging(false)}
      onSave={async ids => { await onReorder(ids); setArranging(false); }} />
  </>;
  // Only the subjects that have exams are offered, each with its count; one subject needs no choice.
  const subjects = SUBJECTS.map(name => ({name, count: exams.filter(exam => exam.subject === name).length})).filter(item => item.count);
  const chosen = subjects.some(item => item.name === subject) ? subject : "";
  const hits = exams.filter(exam => (!chosen || exam.subject === chosen) && (!search.trim() || exam.title.toLocaleLowerCase("ko-KR").includes(search.trim().toLocaleLowerCase("ko-KR"))));
  return <>
    {heading}
    <div className="qb-exam-list-tools">
      <label className="qb-exam-search"><Search size={17} aria-hidden="true" /><input aria-label="시험 이름 검색" placeholder="시험 이름 검색" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="시험 목록 새로고침" title="시험 목록 새로고침" disabled={loading} onClick={refresh}><RefreshCw size={16} /></button>
      {teacher && exams.length > 1 && <button type="button" className="qb-exam-button" disabled={loading} onClick={() => setArranging(true)}><ArrowUpDown size={16} aria-hidden="true" /> 순서 바꾸기</button>}
      {subjects.length > 1 && <div className="qb-exam-subjects" role="group" aria-label="과목으로 거르기">
        {[{name: "", count: exams.length}, ...subjects].map(item => <button key={item.name || "all"} type="button" aria-pressed={chosen === item.name} onClick={() => setSubject(item.name)}>
          {item.name || "전체"}<small>{item.count}</small>
        </button>)}
      </div>}
    </div>
    {loading ? <MotionSkeleton label="시험을 불러오는 중입니다." /> :
      hits.length === 0 ? <section className="qb-exam-panel qb-exam-empty">
        <div className="qb-exam-empty-icon"><ClipboardList size={24} strokeWidth="1.5" /></div>
        <h3>{exams.length ? "조건에 맞는 시험이 없습니다" : "아직 등록된 시험이 없습니다"}</h3>
        {exams.length ? <button type="button" className="qb-exam-button" onClick={() => {setSearch(""); setSubject("");}}>필터 초기화</button> :
          teacher ? <button type="button" className="qb-exam-button" onClick={onCreate}><Plus size={15} /> 첫 시험 만들기</button> :
            <button type="button" className="qb-exam-button" onClick={refresh}>다시 확인</button>}
      </section> : <section className="qb-exam-card-list" aria-label="시험 목록">{hits.map((exam, index) => <ExamCard key={exam.id} exam={exam} index={index} teacher={teacher} studentCount={studentCount} busy={opening === exam.id} onClick={() => !opening && onOpen(exam.id)} />)}</section>}
  </>;
}

// The essays the AI can grade: answered ones.
const aiGradable = (question, answers) => question.type === "essay" && typeof answers?.[question.id] === "string" && answers[question.id].trim() !== "";

function ManualGrade({exam, attempt: initialAttempt, api, endpoint, onSaved, onBack}) {
  const [attempt, setAttempt] = useState(initialAttempt);
  const [edits, setEdits] = useState({});
  const grades = {...attempt.grades};
  for (const [id, edit] of Object.entries(edits)) grades[id] = {...grades[id], ...edit};
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The AI's suggestions: which question it is grading ("all" for every essay) and what failed.
  const [aiBusy, setAiBusy] = useState(null);
  const [aiErrors, setAiErrors] = useState({});
  const manual = exam.questions.filter(question => question.type === "essay" || question.type === "code" || (exam.format === "pdf" && !question.correct?.length));
  const gradable = exam.questions.filter(question => aiGradable(question, attempt.answers));
  const path = `${endpoint}/attempts/${attempt.id}`;
  // The student's notes (pen ink, memos, PDF page notes) as they handed the attempt in, read-only.
  const reviewNotes = useReviewNotes(attempt, {fromBrowser: false});
  const pdfInk = exam.format === "pdf" && Boolean(exam.documents?.question) &&
    Object.keys(attempt.workspace?.notes ?? {}).some(key => key.startsWith("qbank-pdf-notes-v1:"));
  const [showPdfInk, setShowPdfInk] = useState(false);
  // Polls leave the notes out, as they do not change after the attempt is handed in.
  useGradePolling(path + "?workspace=0", hasPendingGrading(attempt) && !saving,
    signal => api(path + "?workspace=0", {signal}), result => setAttempt(current => ({...current, ...result.attempt})));
  function edit(id, field, value) {
    // A grade the teacher changes is the teacher's own.
    setEdits(current => ({...current, [id]: {...current[id], [field]: value, ai: false}}));
  }
  async function suggest(questionId = null) {
    setAiBusy(questionId ?? "all");
    setError("");
    setAiErrors(current => questionId ? {...current, [questionId]: ""} : {});
    try {
      const result = await api(`${endpoint}/attempts/${attempt.id}/ai-grade`, method("POST", questionId ? {questionId} : {}));
      setEdits(current => ({...current, ...result.suggestions}));
      setAiErrors(current => ({...current, ...result.errors}));
    } catch (failure) {
      if (questionId) setAiErrors(current => ({...current, [questionId]: failure.message || "AI가 채점하지 못했어요."}));
      else setError(failure.message || "AI가 채점하지 못했어요.");
    } finally {
      setAiBusy(null);
    }
  }
  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const changes = Object.fromEntries(manual.filter(question => edits[question.id] && grades[question.id]?.score !== "" && grades[question.id]?.score != null)
        .map(question => [question.id, {score: Number(grades[question.id].score), feedback: grades[question.id].feedback ?? "", ai: grades[question.id].ai === true}]));
      const result = await api(path + "/grade", method("PUT", {grades: changes}));
      onSaved(result.attempt);
    } catch (failure) {
      setError(failure.message || "채점을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }
  return <form className="qb-exam-stack" onSubmit={save}>
    <div className="qb-exam-subhead qb-exam-editor-bar"><div><button type="button" className="qb-exam-back" onClick={onBack}><ArrowLeft size={16} /> 응시 결과</button><h3>{attemptStudent(attempt)} 답안 채점</h3></div>
      <div className="qb-exam-inline-actions">
        {exam.format === "pdf" && exam.documents && <PdfLinks exam={exam} teacher endpoint={endpoint} attemptId={attempt.id} />}
        {gradable.length > 0 && <button type="button" className="qb-exam-button qb-exam-ai-grade-all" disabled={aiBusy !== null || saving} onClick={() => suggest()}>
          <Sparkles size={16} aria-hidden="true" />{aiBusy === "all" ? "AI 채점 중…" : `서술형 ${gradable.length}문항 AI 채점`}
        </button>}
        <button type="submit" className="qb-exam-button qb-exam-primary" disabled={saving || aiBusy !== null || !manual.length}>{saving ? "저장 중…" : "채점 저장"}</button>
      </div>
    </div>
    {error && <p className="qb-exam-error" role="alert">{error}</p>}
    {pdfInk && <>
      <button type="button" className="qb-exam-button qb-exam-grade-ink" aria-expanded={showPdfInk} onClick={() => setShowPdfInk(value => !value)}>
        <NotebookPen size={16} aria-hidden="true" />{showPdfInk ? "학생 필기 닫기" : "문제지에 남긴 학생 필기 보기"}
      </button>
      {showPdfInk && <ExamPdfViewer url={examPdfUrl(endpoint, "question", attempt.id)} reviewNotes={reviewNotes} />}
    </>}
    {attempt.codeGrading && <p className="qb-exam-panel qb-exam-code-grading-note" role="status"><Clock3 size={17} aria-hidden="true" /> 코드 답안을 자동 채점하고 있어요. 채점이 끝나면 점수가 여기에 표시돼요.</p>}
    <ExamAiGradingStatus active={aiBusy === "all"} detail="서술형 답안을 검토해 점수와 피드백을 제안하고 있어요." />
    {gradable.length > 0 && <p className="qb-exam-muted qb-exam-ai-grade-hint">AI 채점은 제안이에요. 점수와 피드백을 확인하고 고친 뒤 <strong>채점 저장</strong>을 눌러야 학생에게 반영돼요.</p>}
    {!manual.length && <p className="qb-exam-muted">모든 문항이 자동 채점되었습니다.</p>}
    {exam.questions.map((question, index) => <section className="qb-exam-panel qb-exam-review qb-exam-sheet" key={question.id}>
      <div className="qb-exam-subhead"><h4>문항 <GradedQuestionNumber number={questionNumber(question, index)} score={grades[question.id]?.score} points={question.points} /></h4><span className="qb-exam-tag">{TYPES[question.type]} · {question.points}점</span></div>
      <ReviewedQuestion question={question} answer={attempt.answers?.[question.id]} answerLabel="학생 답안" memoLabel="학생 메모" number={questionNumber(question, index)} pdf={exam.format === "pdf"}
        passage={exam.questions[index - 1]?.passageId === question.passageId ? null : exam.passages.find(item => item.id === question.passageId)}
        instruction={question.passageId && passageInstruction(exam.questions, question.passageId)}
        reviewNotes={reviewNotes} inlinePassageId={reviewNotes && exam.format !== "pdf" ? repeatedInlinePassageId(exam.questions, question) : null} />
      {question.rubric && <div className="qb-exam-rubric"><strong>채점 기준</strong><ExamText>{question.rubric}</ExamText></div>}
      {manual.includes(question) ? <>
        {aiGradable(question, attempt.answers) && <div className="qb-exam-ai-grade-row">
          <button type="button" className="qb-exam-button" disabled={aiBusy !== null || saving} onClick={() => suggest(question.id)}>
            <Sparkles size={15} aria-hidden="true" />{aiBusy === question.id || aiBusy === "all" ? "AI 채점 중…" : grades[question.id]?.ai ? "AI로 다시 채점" : "AI 채점 제안"}
          </button>
          {grades[question.id]?.ai && <span className="qb-exam-tag qb-exam-ai-tag">AI 채점</span>}
          {aiErrors[question.id] && <span className="qb-exam-error" role="alert">{aiErrors[question.id]}</span>}
        </div>}
        <ExamAiGradingStatus active={aiBusy === question.id} detail="이 문항의 점수와 피드백을 제안하고 있어요." />
        <div className="qb-exam-form-grid">
          <label className="qb-exam-field"><span>획득 점수 · 최대 {question.points}점</span><input type="number" min="0" max={question.points} step="0.01" value={grades[question.id]?.score ?? ""} onChange={event => edit(question.id, "score", event.target.value)} /></label>
          <label className="qb-exam-field"><span>피드백</span><textarea rows="3" value={grades[question.id]?.feedback ?? ""} onChange={event => edit(question.id, "feedback", event.target.value)} /></label>
        </div>
      </> : <p>자동 채점 <strong>{grades[question.id]?.score ?? "—"} / {question.points}점</strong></p>}
    </section>)}
  </form>;
}

function ExamConfirmationDialog({title, children, confirmLabel, busyLabel, danger = false, busy, error, onCancel, onConfirm}) {
  const dialog = useRef(null);
  const id = useId();
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  return <dialog ref={dialog} className="qb-exam-panel qb-delete-dialog qb-exam-confirm-dialog" role="alertdialog"
    aria-labelledby={id + "-title"} aria-describedby={id + "-description"}
    onCancel={event => {event.preventDefault(); if (!busy) onCancel();}}>
    <h3 id={id + "-title"}>{title}</h3>
    <div id={id + "-description"} className="qb-exam-confirm-description">{children}</div>
    {error && <p role="alert" className="qb-exam-error">{error}</p>}
    <div className="qb-exam-inline-actions">
      <button type="button" className="qb-exam-button" onClick={onCancel} disabled={busy} autoFocus>취소</button>
      <button type="button" className={`qb-exam-button ${danger ? "qb-exam-danger" : "qb-exam-primary"}`}
        onClick={onConfirm} disabled={busy}>{busy ? busyLabel : confirmLabel}</button>
    </div>
  </dialog>;
}

function DeleteAttemptDialog({attempt, busy, error, onCancel, onDelete}) {
  return <ExamConfirmationDialog title="응시 기록을 삭제할까요?" confirmLabel="기록 삭제" busyLabel="삭제 중…"
    danger busy={busy} error={error} onCancel={onCancel} onConfirm={onDelete}>
    <p><strong>{attemptStudent(attempt)}</strong> · <time dateTime={attempt.startedAt}>{dateText(attempt.startedAt)}</time>
      {attempt.round != null && ` · ${attempt.round}회차`}</p>
    <p>답안과 채점 기록이 함께 삭제되며 복구할 수 없어요.{attempt.status === "active" && " 진행 중인 응시도 종료돼요."}</p>
  </ExamConfirmationDialog>;
}

function Results({exam, api, endpoint, notify}) {
  const [data, setData] = useState(null);
  const [grading, setGrading] = useState(null);
  const [openingGrade, setOpeningGrade] = useState(null);
  const [deletion, setDeletion] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const snapshot = useRef(0);
  const heading = useRef(null);
  const deleteTrigger = useRef(null);
  const path = `${endpoint}/results`;
  const loadResults = useCallback(async signal => {
    const generation = snapshot.current;
    try {
      const result = await api(path, {signal});
      return generation === snapshot.current ? result : null;
    } catch (failure) {
      if (generation === snapshot.current) throw failure;
      return null;
    }
  }, [api, path]);
  useEffect(() => {
    const request = new AbortController();
    loadResults(request.signal).then(result => {
      if (!request.signal.aborted && result) {
        setData(result);
        setError("");
      }
    }).catch(failure => {
      if (!request.signal.aborted) setError(failure.message || "응시 결과를 불러오지 못했습니다.");
    });
    return () => request.abort();
  }, [loadResults, revision]);
  useGradePolling(path, !grading && !deletion && Boolean(data?.attempts.some(hasPendingGrading)),
    loadResults, result => {setData(result); setError("");});

  async function grade(attempt) {
    if (openingGrade || deletion) return;
    setOpeningGrade(attempt.id);
    try {
      setError("");
      const result = await api(`${endpoint}/attempts/${attempt.id}`);
      setGrading({attempt: {...attempt, ...result.attempt}, exam: result.exam || exam});
    } catch (failure) {
      setError(failure.message || "학생 답안을 불러오지 못했습니다.");
    } finally {
      setOpeningGrade(null);
    }
  }

  function cancelDeletion() {
    setDeletion(null);
    requestAnimationFrame(() => deleteTrigger.current?.focus());
  }

  async function deleteAttempt() {
    if (!deletion || deleting) return;
    setDeleting(true);
    setDeleteError("");
    let message = "응시 기록을 삭제했습니다.";
    try {
      await api(`${endpoint}/attempts/${deletion.id}`, method("DELETE"));
    } catch (failure) {
      if (failure.status !== 404) {
        setDeleteError(failure.message || "응시 기록을 삭제하지 못했습니다. 다시 시도해 주세요.");
        return;
      }
      message = "응시 기록을 찾을 수 없어 결과 목록을 다시 불러옵니다.";
    } finally {
      setDeleting(false);
    }
    // A read started before the delete may still contain the row and old aggregate scores.
    snapshot.current += 1;
    setDeletion(null);
    setData(null);
    setError("");
    setRevision(current => current + 1);
    notify?.(message);
    requestAnimationFrame(() => heading.current?.focus());
  }

  if (grading) return <ManualGrade exam={grading.exam} attempt={grading.attempt} api={api} endpoint={endpoint} onBack={() => {
    setGrading(null);
    setRevision(current => current + 1);
  }} onSaved={() => {
    setGrading(null);
    setRevision(current => current + 1);
    notify?.("채점을 저장했습니다.");
  }} />;
  const practice = Boolean(data?.students);
  const gradingCode = Boolean(data?.attempts.some(attempt => attempt.codeGrading));
  return <div className="qb-exam-stack">
    <div className="qb-exam-subhead"><h3 ref={heading} tabIndex={-1}>응시 결과</h3><a className="qb-exam-button" href={`${endpoint}/results.csv`} download><Download size={16} /> 점수 CSV</a></div>
    {deletion && <DeleteAttemptDialog attempt={deletion} busy={deleting} error={deleteError} onCancel={cancelDeletion} onDelete={deleteAttempt} />}
    {error && <p role="alert" className="qb-exam-error">{error} <button type="button" className="qb-exam-back" onClick={() => setRevision(current => current + 1)}>다시 확인</button></p>}
    {!data && !error && <p role="status">응시 결과를 불러오는 중입니다.</p>}
    {data && <>
      {practice && <section className="qb-exam-panel qb-exam-results">
        <div className="qb-exam-subhead"><h4>학생별 모의시험 기록</h4><span className="qb-exam-muted">{gradingCode ? "코드 채점이 끝난 풀이 기준" : "제출한 풀이 기준"}</span></div>
        {!data.students.length ? <p className="qb-exam-muted">{gradingCode ? "코드 채점이 끝나면 점수를 집계합니다." : "아직 제출한 학생이 없습니다."}</p> :
          <div className="qb-exam-table-wrap"><table><thead><tr><th>학생</th><th>풀이 횟수</th><th>최고 점수</th><th>최근 점수</th><th>점수를 집계한 최근 제출</th></tr></thead>
            <tbody>{[...data.students].sort((a, b) => a.studentName.localeCompare(b.studentName, "ko")).map(student => <tr key={student.studentId}>
              <td>{student.studentName || "응시자"}</td><td>{student.attempts}회</td>
              <td><strong>{student.bestScore}</strong> / {student.maxScore}</td><td>{student.latestScore} / {student.maxScore}</td>
              <td>{dateText(student.latestAt)}</td>
            </tr>)}</tbody>
          </table></div>}
      </section>}
      <section className="qb-exam-panel qb-exam-results">
        <h4>{practice ? "전체 풀이 기록" : "학생별 점수"}</h4>
        {!data.attempts.length ? <p className="qb-exam-muted">응시 기록이 없습니다.</p> :
          <div className="qb-exam-table-wrap"><table><thead><tr><th>학생</th>{practice && <th>회차</th>}<th>시작</th><th>상태</th><th>점수</th><th>관리</th></tr></thead>
            <tbody>{data.attempts.map(attempt => <tr key={attempt.id}>
              <td>{attemptStudent(attempt)}</td>
              {practice && <td>{attempt.round}회차</td>}
              <td>{dateText(attempt.startedAt)}</td><td>{gradingStatus(attempt) || (attempt.status === "active" ? "응시 중" : attempt.status === "graded" ? "채점 완료" : practice ? "서술형 미채점" : "채점 대기")}</td>
              <td>{hasReportedScore(attempt) ? `${attempt.score} / ${attempt.maxScore}` : "—"}</td>
              <td><div className="qb-exam-result-actions">
                {attempt.status !== "active" && <button type="button" className="qb-exam-button" disabled={openingGrade !== null} onClick={() => grade(attempt)}>
                  {openingGrade === attempt.id ? "불러오는 중…" : "검토·채점"}
                </button>}
                <button type="button" className="qb-exam-button qb-exam-attempt-delete" disabled={openingGrade !== null}
                  aria-label={`${attemptStudent(attempt)} ${dateText(attempt.startedAt)} 응시 기록 삭제`}
                  onClick={event => {deleteTrigger.current = event.currentTarget; setDeleteError(""); setDeletion(attempt);}}>
                  <Trash2 size={14} aria-hidden="true" /> 삭제
                </button>
              </div></td>
            </tr>)}</tbody>
          </table></div>}
      </section>
      <section className="qb-exam-panel qb-exam-results">
        <div className="qb-exam-subhead"><h4>문항별 정답률</h4>{data.itemBasis === "first" && <span className="qb-exam-muted">학생마다 첫 제출만 반영</span>}</div>
        {data.items.length === 0 && <p className="qb-exam-muted">채점 데이터가 없습니다.</p>}
        {data.items.map((item, index) => <div className="qb-exam-analysis-row" key={item.id}>
          <span className="qb-exam-tag">{index + 1}번</span><span>{plainPreview(item.prompt)}</span>
          {item.gradedCount > 0 ? (() => {
            const rate = Math.round(100 * item.correctCount / item.gradedCount);
            return <><span className="qb-exam-meter" role="img" aria-label={`${index + 1}번 정답률 ${rate}%`} data-level={rate < 40 ? "low" : rate < 70 ? "mid" : "high"} style={{"--qb-rate": rate / 100, "--i": Math.min(index, 20)}}><span /></span><strong>{rate}%</strong></>;
          })() : <span className="qb-exam-muted qb-exam-analysis-wait">채점 대기</span>}
        </div>)}
      </section>
    </>}
  </div>;
}

function Details({detail, classroom, api, endpoint, notify, onBack, onEdit, onOpen, onRemoved, onBegin, onView}) {
  const {exam} = detail;
  const [freshAttempts, setFreshAttempts] = useState(null);
  const attempts = freshAttempts ?? detail.attempts;
  const [active, setActive] = useState("info");
  const [preview, setPreview] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [examAction, setExamAction] = useState("");
  const [examActionError, setExamActionError] = useState("");
  const [state, stateLabel] = examState(exam);
  const canManage = classroom.canManage;
  const pdfOnly = isPdfOnlyExam(exam);
  const publishedPdfOnly = exam.publishedPdfOnly ?? pdfOnly;
  const hasResultsTab = canManage && Boolean((exam.publishedAt && !publishedPdfOnly) || detail.attemptCount > 0);
  const tab = hasResultsTab ? active : "info";
  const practice = !pdfOnly && isPractice(exam.settings);
  const hasPdf = exam.format === "pdf" && Boolean(exam.documents?.question) && (canManage || pdfOnly);
  const running = attempts.find(attempt => attempt.status === "active");
  const showPdfLinks = canManage || (pdfOnly ? hasPdf : state === "open" && running);
  // Teachers may try a published exam at any time and as often as they like.
  const startable = !publishedPdfOnly && (canManage ? state !== "draft" : state === "open" && attempts.length < attemptLimit(exam.settings));
  const numberQuestions = exam.questionCount ?? exam.questions?.length;
  const finished = attempts.filter(attempt => attempt.status !== "active");
  const latest = finished[0];
  const scored = finished.filter(attempt => attempt.resultsVisible && hasReportedScore(attempt));
  const bestScore = scored.length ? Math.max(...scored.map(attempt => attempt.score)) : null;
  const bestAttempt = practice && scored.length > 1 ? scored.find(attempt => attempt.score === bestScore) : null;
  const [confirming, setConfirming] = useState(false);
  // 한 문제씩 풀기: a practice attempt graded question by question.
  const [oneByOne, setOneByOne] = useState(false);
  const confirmHeading = useRef(null);
  const startButton = useRef(null);
  const examActionTrigger = useRef(null);
  useGradePolling(endpoint, tab === "info" && finished.some(hasPendingGrading),
    signal => api(endpoint, {signal}), result => setFreshAttempts(result.attempts));
  useEffect(() => {
    if (confirming) confirmHeading.current?.focus();
  }, [confirming]);
  function cancelStart() {
    setConfirming(false);
    startButton.current?.focus();
  }

  async function perform(action, message, callback, reportError = setError) {
    if (pending) return;
    setPending(action);
    reportError("");
    try {
      const result = await callback();
      if (message) notify?.(message);
      return result;
    } catch (failure) {
      reportError(failure.message || "작업을 완료하지 못했습니다.");
    } finally {
      setPending("");
    }
  }

  async function update(action, message) {
    const result = await perform(action, message, () => api(`${endpoint}/${action}`, method("POST")));
    if (result) onOpen(result.exam.id);
  }

  function askExamAction(event, action) {
    examActionTrigger.current = event.currentTarget;
    setExamActionError("");
    setExamAction(action);
  }

  function cancelExamAction() {
    setExamAction("");
    requestAnimationFrame(() => examActionTrigger.current?.focus());
  }

  async function confirmExamAction() {
    const remove = examAction === "delete";
    const message = remove ? "시험을 삭제했습니다." : "시험 게시를 취소했습니다.";
    const result = await perform(examAction, message, async () => {
      if (!remove) return api(`${endpoint}/unpublish`, method("POST"));
      await api(endpoint, method("DELETE"));
      return true;
    }, setExamActionError);
    if (!result) return;
    setExamAction("");
    if (remove) onRemoved();
    else onOpen(result.exam.id, {updatedExam: result.exam});
  }

  // 응시하기 and 한 문제씩 풀기 start from the beginning; with an attempt in progress, that one is
  // handed in as it stands (이어서 하기 goes on with it). A practice exam without a time limit and
  // nothing in progress starts at once; otherwise the student confirms first.
  const begin = each => perform("start", "", () => onBegin({oneByOne: each, restarting: running?.id}));
  function requestStart(each = false) {
    setOneByOne(each);
    if (practice && !exam.settings.durationMinutes && !running) begin(each);
    else setConfirming(true);
  }
  const confirmsStart = !(practice && !exam.settings.durationMinutes) || Boolean(running);
  const deletingExam = examAction === "delete";

  return <div className="qb-exam-workspace">
    <header className="qb-exam-page-heading">
      <div><button type="button" className="qb-exam-back" onClick={onBack}><ArrowLeft size={16} /> 시험 목록</button><div className="qb-exam-card-title"><h2>{exam.title}</h2>{practice && <PracticeTag />}<span className={`qb-exam-tag qb-exam-state-${state}`}>{stateLabel}</span></div><p>{[exam.subjectLabel || exam.subject, classroom.name, pdfOnly && "PDF 열람용", peopleText(exam)].filter(Boolean).join(" · ")}</p></div>
      <div className="qb-exam-inline-actions">
        {canManage && <button type="button" className="qb-exam-button qb-exam-primary" onClick={onEdit}>시험 편집</button>}
        {startable && allowsOneByOne(exam.settings) && <button type="button" className="qb-exam-button qb-exam-one-by-one" disabled={Boolean(pending)} onClick={() => requestStart(true)}
          aria-expanded={confirmsStart ? confirming && oneByOne : undefined} aria-controls={confirmsStart ? "qb-exam-start-confirm" : undefined}
          title={running ? "풀던 응시를 제출하고, 처음부터 한 문제씩 풀어요" : "한 문제를 풀고 다음을 누르면 채점하고 해설을 보여 줘요"}>
          <ListChecks size={16} aria-hidden="true" /> 한 문제씩 풀기
        </button>}
        {startable && <button type="button" ref={startButton} className={`qb-exam-button${running ? "" : " qb-exam-primary"}`} disabled={Boolean(pending)}
          aria-expanded={confirmsStart ? confirming && !oneByOne : undefined} aria-controls={confirmsStart ? "qb-exam-start-confirm" : undefined}
          title={running ? "풀던 응시를 제출하고, 처음부터 새로 풀어요" : undefined} onClick={() => requestStart(false)}>
          {pending === "start" && !confirming ? "시작하는 중…" : <>{running ? <RotateCcw size={15} aria-hidden="true" /> : null}응시하기{running ? null : <ArrowRight size={16} />}</>}
        </button>}
        {Boolean(running) && <button type="button" className="qb-exam-button qb-exam-primary" disabled={Boolean(pending)} onClick={() => perform("resume", "", () => onView(running.id))}
          title="풀던 응시를 그대로 이어서 풀어요">이어서 하기 <ArrowRight size={16} /></button>}
      </div>
    </header>
    {examAction && <ExamConfirmationDialog
      title={deletingExam ? "시험을 영구 삭제할까요?" : "시험 게시를 취소할까요?"}
      confirmLabel={deletingExam ? "시험 삭제" : "게시 취소"} busyLabel={deletingExam ? "삭제 중…" : "게시 취소 중…"}
      danger={deletingExam} busy={Boolean(pending)} error={examActionError} onCancel={cancelExamAction} onConfirm={confirmExamAction}>
      <p><strong>{exam.title}</strong></p>
      {deletingExam ? <p>학생과 선생님의 응시 기록, 답안, 채점 결과와 첨부 PDF가 함께 삭제돼요. 삭제한 시험은 복구할 수 없어요.</p> : <>
        <p>시험이 학생 목록에서 숨겨져요. 진행 중인 학생도 다시 게시할 때까지 이어서 풀 수 없어요.</p>
        <p>저장된 답안과 결과는 보관돼요. 제한 시간이 있는 응시의 타이머는 계속 흘러요.</p>
      </>}
    </ExamConfirmationDialog>}
    {confirming && startable && <section id="qb-exam-start-confirm" className="qb-exam-panel qb-exam-start-confirm qb-reveal" aria-labelledby="qb-exam-start-title" onKeyDown={event => event.key === "Escape" && cancelStart()}>
      <h3 id="qb-exam-start-title" ref={confirmHeading} tabIndex={-1}>{running ? oneByOne ? "처음부터 한 문제씩 풀까요?" : "처음부터 새로 응시할까요?" : oneByOne ? "한 문제씩 풀기를 시작할까요?" : practice ? "모의시험을 시작할까요?" : "시험을 시작할까요?"}</h3>
      {running && <p className="qb-exam-start-warning" role="note"><CircleAlert size={16} aria-hidden="true" /><span>풀던 응시는 지금까지 쓴 답으로 제출하고 끝나요. 이어서 풀려면 <b>이어서 하기</b>를 눌러 주세요.</span></p>}
      <ul>
        {Number.isFinite(numberQuestions) && <li><strong>문항</strong>{numberQuestions}개</li>}
        <li><strong>제한 시간</strong>{!exam.settings.durationMinutes ? "없음" : canManage ? `없음 · 선생님은 시간 제한 없이 풉니다 (학생은 ${exam.settings.durationMinutes}분)` : `${exam.settings.durationMinutes}분 · 시작하면 바로 시간이 흐릅니다`}</li>
        {canManage ? <li><strong>응시 기회</strong>선생님은 기간·횟수·시간 제한 없이 풀 수 있습니다</li> :
          practice ? <li><strong>응시 기회</strong>제한 없음 · 언제든 다시 풀 수 있습니다</li> :
          <li><strong>응시 기회</strong>{exam.settings.maxAttempts - attempts.length}회 남음{exam.settings.maxAttempts - attempts.length === 1 ? " · 이번이 마지막입니다" : ""}</li>}
        {exam.settings.closesAt && !canManage && <li><strong>마감</strong>{dateText(exam.settings.closesAt)}</li>}
      </ul>
      <p className="qb-exam-muted">{oneByOne ? "한 문제를 풀고 다음을 누르면 채점하고 정답과 해설을 보여 줍니다. 채점한 문항의 답은 바꿀 수 없어요."
        : `답안은 입력할 때마다 저장되고, 제출하기 전까지 고칠 수 있습니다.${practice ? " 제출하면 바로 점수와 해설을 볼 수 있습니다." : ""}`}</p>
      <div className="qb-exam-inline-actions">
        <button type="button" className="qb-exam-button" onClick={cancelStart}>취소</button>
        <button type="button" className="qb-exam-button qb-exam-primary" disabled={Boolean(pending)} onClick={() => begin(oneByOne)}>{pending === "start" ? "시작하는 중…" : running ? "제출하고 새로 시작" : "시작하기"} <ArrowRight size={16} /></button>
      </div>
    </section>}
    {error && <p className="qb-exam-error" role="alert">{error}</p>}
    {hasResultsTab && <nav className="qb-exam-tabs" aria-label="시험 관리">
      <button type="button" aria-pressed={tab === "info"} onClick={() => setActive("info")}>시험 정보</button>
      <button type="button" aria-pressed={tab === "results"} onClick={() => setActive("results")}>응시 결과</button>
    </nav>}
    {tab === "results" && <Results exam={exam} api={api} endpoint={endpoint} notify={notify} />}
    {tab === "info" && <>
      <section className="qb-exam-panel qb-exam-stack">
        <div className="qb-exam-subhead"><h3>시험 정보</h3>{showPdfLinks && <PdfLinks endpoint={endpoint} exam={exam} teacher={canManage} results={pdfOnly} attemptId={canManage || pdfOnly ? undefined : running.id} />}</div>
        {practice && <p className="qb-exam-practice-note"><NotebookPen size={16} aria-hidden="true" /> 모의시험은 횟수 제한 없이 언제든 다시 풀 수 있고, 제출하면 점수·정답·해설을 확인할 수 있어요. <b>한 문제씩 풀기</b>를 고르면 문항마다 채점해 줘요.</p>}
        {exam.description && <ExamText>{exam.description}</ExamText>}
        {hasPdf && <>
          <button type="button" className="qb-exam-button" aria-expanded={preview} onClick={() => setPreview(value => !value)}>
            <FileText size={16} aria-hidden="true" /> {canManage ? (preview ? "원본 미리보기 닫기" : "원본 미리보기") : (preview ? "시험지 닫기" : "시험지 보기")}
          </button>
          {preview && <ExamPdfViewer url={examPdfUrl(endpoint, "question")} />}
        </>}
        {pdfOnly ? <>
          {canManage && <p className="qb-exam-muted">온라인 답안을 받으려면 시험을 편집해 채점표에 문항을 추가하세요.</p>}
          {!canManage && !hasPdf && <div className="qb-exam-inline-actions">
            <p className="qb-exam-muted">공개 시각이 되면 시험지를 열 수 있어요.</p>
            <button type="button" className="qb-exam-button" onClick={() => onOpen(exam.id, {record: false})}><RefreshCw size={15} aria-hidden="true" /> 공개 상태 확인</button>
          </div>}
          <div className="qb-exam-schedule"><CalendarDays size={16} aria-hidden="true" />
            {exam.settings.opensAt && <span>시험지 공개 {dateText(exam.settings.opensAt)}</span>}
            <span>정답·해설 공개 {exam.settings.release === "deadline" ? dateText(exam.settings.closesAt) : exam.settings.release === "immediate" ? "시험지와 함께" : exam.releasedAt ? "완료" : "선생님이 공개할 때"}</span>
          </div>
        </> : <>
          <dl className="qb-exam-stats">
            {Number.isFinite(numberQuestions) && <Stat label="문항">{numberQuestions}개</Stat>}
            <Stat label="제한 시간"><Clock3 size={14} /> {exam.settings.durationMinutes ? `${exam.settings.durationMinutes}분` : "없음"}</Stat>
            <Stat label="응시 횟수">{practice ? "제한 없음" : `${exam.settings.maxAttempts}회`}</Stat>
            <Stat label="정답 공개">{practice ? RELEASES.immediate : RELEASES[exam.settings.release]}</Stat>
          </dl>
          <div className="qb-exam-schedule"><CalendarDays size={16} />{practice && !exam.settings.opensAt && !exam.settings.closesAt ? <span>기간 제한 없이 언제든 풀 수 있습니다</span> : <><span>시작 {dateText(exam.settings.opensAt)}</span><span>마감 {dateText(exam.settings.closesAt)}</span></>}</div>
        </>}
      </section>
      {canManage && <section className="qb-exam-panel qb-exam-stack">
        <h3>시험 관리</h3>
        <div className="qb-exam-inline-actions">
          {!exam.publishedAt && <button type="button" className="qb-exam-button qb-exam-primary" disabled={Boolean(pending)} onClick={() => update("publish", "시험을 게시했습니다.")}>{pdfOnly ? "PDF 열람용 게시" : "시험 게시"}</button>}
          {exam.publishedAt && <button type="button" className="qb-exam-button" disabled={Boolean(pending)} onClick={event => askExamAction(event, "unpublish")}>게시 취소</button>}
          {exam.publishedAt && exam.settings.release === "manual" && <button type="button" className="qb-exam-button" disabled={Boolean(pending) || Boolean(exam.releasedAt)} onClick={() => window.confirm(publishedPdfOnly ? "클래스 학생에게 정답과 해설 PDF를 공개할까요?" : "시험을 제출한 학생에게 정답과 해설을 공개할까요?") && update("release", "정답과 해설을 공개했습니다.")}>{exam.releasedAt ? "정답·해설 공개됨" : "정답과 해설 공개"}</button>}
          <button type="button" disabled={Boolean(pending)} className="qb-exam-button" onClick={() => update("duplicate", "새 시험 초안으로 복제했습니다.")}><Copy size={15} /> 시험 복제</button>
          <button type="button" disabled={Boolean(pending)} className="qb-exam-button qb-exam-text-danger" onClick={event => askExamAction(event, "delete")}><Trash2 size={15} aria-hidden="true" /> 시험 삭제</button>
        </div>
      </section>}
      {/* Teachers can take a published exam like a student; their attempts stay out of the results. */}
      {(attempts.length > 0 || (!publishedPdfOnly && (!canManage || exam.publishedAt))) && <section className="qb-exam-panel qb-exam-stack">
        <h3>내 응시 기록</h3>
        {canManage && !publishedPdfOnly && <p className="qb-exam-muted">선생님은 시작 전이나 마감 후에도 횟수·시간 제한 없이 직접 풀어 볼 수 있습니다. 선생님의 응시는 학생 응시 결과와 통계에 포함되지 않습니다.</p>}
        {attempts.length === 0 && <p className="qb-exam-muted">{practice ? "아직 풀어 보지 않았습니다. 부담 없이 시작해 보세요." : "아직 응시하지 않았습니다."}</p>}
        {practice && (scored.length > 0 || latest?.codeGrading) && <dl className="qb-exam-stats qb-exam-practice-stats">
          <Stat label="최고 점수">{bestScore == null ? "—" : <><strong>{bestScore}</strong> / {scored[0].maxScore}점</>}</Stat>
          <Stat label="최근 점수">{latest.codeGrading ? gradingStatus(latest) : scored.length ? `${scored[0].score} / ${scored[0].maxScore}점` : "—"}</Stat>
          <Stat label="풀이 횟수">{finished.length}회</Stat>
        </dl>}
        {attempts.map((attempt, index) => <div className="qb-exam-history-row" key={attempt.id}>
          <span><strong>{attempts.length - index}회차</strong>{attempt === bestAttempt && <span className="qb-exam-tag qb-exam-state-open qb-exam-best-tag">최고</span>}<small>{dateText(attempt.startedAt)}</small></span>
          <span>{attempt.status === "active" ? "응시 중" : gradingStatus(attempt) || (attempt.resultsVisible && hasReportedScore(attempt) ? `${attempt.score} / ${attempt.maxScore}점` : "제출 완료")}</span>
          <button type="button" className="qb-exam-button" disabled={Boolean(pending)} onClick={() => perform("view", "", () => onView(attempt.id))}>{attempt.status === "active" ? "이어서 하기" : "결과 보기"}</button>
        </div>)}
      </section>}
    </>}
  </div>;
}

function ClassExams({classroom, api, notify}) {
  const base = classBase(classroom);
  const [exams, setExams] = useState([]);
  const [studentCount, setStudentCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // An address naming an exam opens on its loading notice, never on the list first.
  const start = useStartingRoute();
  const [view, setView] = useState(() => start.exam ? {name: "opening"} : {name: "index"});
  const [detailsLoading, setDetailsLoading] = useState(() => Boolean(start.exam));
  const fallBackToIndex = useCallback(() => setView(current => current.name === "opening" ? {name: "index"} : current), []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api(base);
      setExams(result.exams);
      setStudentCount(result.studentCount ?? 0);
    } catch (failure) {
      setError(failure.message || "시험 목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [api, base]);
  useGradePolling(base, view.name === "index" && !loading && !detailsLoading && exams.some(exam => hasPendingGrading(exam.progress)),
    signal => api(base, {signal}), result => {
      setExams(result.exams);
      setStudentCount(result.studentCount ?? 0);
    });

  // 순서 바꾸기: the list takes the saved order (the server refuses it if an exam came or went).
  const reorder = useCallback(async ids => {
    await api(`${base}/order`, method("PUT", {ids}));
    setExams(list => ids.map(id => list.find(exam => exam.id === id)).filter(Boolean));
    notify("시험 순서를 저장했어요.");
  }, [api, base, notify]);

  const open = useCallback(async (id, {record = true, updatedExam} = {}) => {
    setError("");
    setDetailsLoading(id);
    try {
      const detail = await api(`${base}/${id}`);
      setView({name: "detail", detail});
      if (record) writeRoute({exam: id, attempt: null});
    } catch (failure) {
      setError(failure.message || "시험을 불러오지 못했습니다.");
      if (updatedExam) {
        // The write has already succeeded. Keep its publication state even if details fail to refresh.
        setView(current => current.name === "detail" && current.detail.exam.id === id
          ? {...current, detail: {...current.detail, exam: updatedExam}} : current);
      } else fallBackToIndex();
    } finally {
      setDetailsLoading(false);
    }
  }, [api, base, fallBackToIndex]);

  // `restarting`: the attempt in progress, handed in for a new one from the beginning.
  const loadAttempt = useCallback(async (examId, attemptId, {record = true, oneByOne = false, restarting = null} = {}) => {
    const endpoint = `${base}/${examId}/attempts`;
    const result = attemptId ? await api(`${endpoint}/${attemptId}`)
      : restarting ? await api(`${endpoint}/${restarting}/restart`, method("POST", {oneByOne}))
        : await api(endpoint, method("POST", oneByOne ? {oneByOne: true} : undefined));
    setView({name: "attempt", ...result});
    if (record) writeRoute({exam: examId, attempt: result.attempt.id});
  }, [api, base]);

  // Opens the exam or attempt named in the address bar (a shared link, or the browser's back/forward).
  const showAddress = useCallback(() => {
    const {exam: examId, attempt: attemptId} = readRoute();
    if (!examId) {
      setView({name: "index"});
      refresh();
    } else if (attemptId) {
      setError("");
      setDetailsLoading(true);
      loadAttempt(examId, attemptId, {record: false})
        .catch(failure => {
          setError(failure.message || "답안을 불러오지 못했습니다.");
          fallBackToIndex();
        })
        .finally(() => setDetailsLoading(false));
    } else {
      open(examId, {record: false});
    }
  }, [loadAttempt, open, refresh, fallBackToIndex]);

  useEffect(() => {
    if (readRoute().exam) refresh();
    showAddress();
  }, [showAddress, refresh]);
  useHistoryNavigation(showAddress);

  function back() {
    setView({name: "index"});
    writeRoute({exam: null, attempt: null});
    refresh();
  }

  function saved(exam, message) {
    notify?.(message);
    open(exam.id);
  }

  // Leaving an attempt or its results returns to the exam, or starts a fresh practice attempt on
  // "restart" ("restart-one" for 한 문제씩 풀기 again).
  function leaveAttempt(examId, next) {
    if (next !== "restart" && next !== "restart-one") {
      open(examId);
      return;
    }
    setError("");
    setDetailsLoading(examId);
    loadAttempt(examId, null, {oneByOne: next === "restart-one"})
      .catch(failure => {
        setError(failure.message || "모의시험을 다시 시작하지 못했습니다.");
        open(examId);
      })
      .finally(() => setDetailsLoading(false));
  }

  return <section className="qb-exam" aria-label="클래스 시험">
    {error && <p className="qb-exam-error" role="alert">{error}</p>}
    {(detailsLoading && view.name !== "index") || view.name === "opening" ? <div className="qb-exam-panel qb-exam-empty" role="status"><p>시험 정보를 불러오는 중입니다.</p></div> :
      view.name === "index" ? <ExamIndex teacher={classroom.canManage} exams={exams} studentCount={studentCount} loading={loading} opening={detailsLoading} refresh={refresh} onOpen={open} onCreate={() => setView({name: "edit"})} onReorder={reorder} /> :
        view.name === "edit" ? <ExamEditor key={view.exam?.id ?? "new"} base={base} exam={view.exam} api={api} onBack={view.exam?.id ? () => open(view.exam.id) : back} onSaved={saved} /> :
          view.name === "detail" ? <Details key={view.detail.exam.id} detail={view.detail} classroom={classroom} api={api} endpoint={`${base}/${view.detail.exam.id}`} notify={notify} onBack={back} onEdit={() => setView({name: "edit", exam: view.detail.exam})} onOpen={open} onRemoved={back} onBegin={options => loadAttempt(view.detail.exam.id, null, options)} onView={id => loadAttempt(view.detail.exam.id, id)} /> :
            view.attempt.status === "active" ? <ExamAttempt key={`${view.attempt.id}:${view.restarts ?? 0}`} exam={view.exam} attempt={view.attempt} api={api} endpoint={`${base}/${view.exam.id}`} onBack={next => leaveAttempt(view.exam.id, next)} onUnavailable={back}
              onReset={result => {
                // 새로 응시하기 starts another attempt: the address follows, without a new history entry.
                if (result.attempt.id !== view.attempt.id) writeRoute({exam: view.exam.id, attempt: result.attempt.id}, {push: false});
                setView(current => ({name: "attempt", ...result, restarts: (current.restarts ?? 0) + 1}));
              }} /> :
              <AttemptReview key={view.attempt.id} exam={view.exam} attempt={view.attempt} endpoint={`${base}/${view.exam.id}`} onBack={next => leaveAttempt(view.exam.id, next)} />}
  </section>;
}

export default function ExamWorkspace({classroom, api, notify}) {
  return <ClassExams key={classroom.id} classroom={classroom} api={api} notify={notify} />;
}
