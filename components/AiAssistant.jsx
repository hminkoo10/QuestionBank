"use client";

import {createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState} from "react";
import {ArrowUp, Ban, RotateCcw, Sparkles, Square, TriangleAlert, X} from "lucide-react";
import AiMarkdown from "./AiMarkdown.jsx";
import {readEvents} from "./aiAnswer.js";
import {questionNumber} from "./examPresentation";
import {HISTORY_ANSWER_LENGTH, MAX_HISTORY_MESSAGES, MAX_MESSAGE_LENGTH, WARNING_LIMIT} from "../lib/ai-options.js";
import "./ai-assistant.css";

// The AI helper on an exam's results, like a support chat on a website: a small launcher at the
// bottom right and a "물어보기" button beside each explanation open a chat about one question.
// The AI, its model and key are set by an administrator; the browser only talks to this app.

const AssistantContext = createContext(null);
// What goes back to the AI with each question; the server keeps the newest messages within it.

export const useAiAssistant = () => useContext(AssistantContext);

class Failure extends Error {}

// `askable` limits the questions that may be asked about (한 문제씩 풀기: those already checked),
// with `grades` their scores so far; without a launcher, only the buttons open the chat.
export function AiAssistantProvider({exam, attempt, endpoint, children, askable = null, grades: shownGrades = null, launcher: withLauncher = true}) {
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [questionId, setQuestionId] = useState(null);
  const [threads, setThreads] = useState({});
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const controller = useRef(null);
  const opener = useRef(null);
  const launcher = useRef(null);
  const visible = Boolean(endpoint && (attempt.resultsVisible || askable));

  useEffect(() => {
    if (!visible) return undefined;
    const request = new AbortController();
    fetch("/api/assistant", {credentials: "same-origin", signal: request.signal})
      .then(response => response.ok ? response.json() : null)
      .then(result => result && setStatus(result))
      .catch(() => {});
    return () => request.abort();
  }, [visible]);
  useEffect(() => () => controller.current?.abort(), []);

  const available = visible && Boolean(status?.available);
  const grades = shownGrades ?? attempt.grades ?? {};
  const missed = question => Number.isFinite(grades[question.id]?.score) && grades[question.id].score < question.points;
  const askableKey = askable?.join(",") ?? null;
  const canAsk = useCallback(id => askableKey === null || askableKey.split(",").includes(id), [askableKey]);
  const questions = exam.questions.filter(item => canAsk(item.id));
  const current = questions.find(item => item.id === questionId) ?? questions.find(missed) ?? questions[0];

  const ask = useCallback((id, from) => {
    opener.current = from ?? null;
    if (id) setQuestionId(id);
    setError(null);
    setShown(true);
    setOpen(true);
  }, []);

  function close() {
    setOpen(false);
    const target = opener.current?.isConnected ? opener.current : launcher.current;
    requestAnimationFrame(() => target?.focus());
  }

  async function send(text) {
    const content = text.trim();
    if (!content || busy || !current) return;
    const id = current.id;
    // Off-topic questions and their warnings are not part of the conversation the AI sees.
    const history = (threads[id] ?? []).filter(message => message.role !== "warning" && !message.offTopic);
    const messages = [...history, {role: "user", content}].slice(-MAX_HISTORY_MESSAGES)
      .map(message => ({role: message.role, content: message.content.slice(0, HISTORY_ANSWER_LENGTH), ...(message.sig ? {sig: message.sig} : {})}));
    const update = change => setThreads(all => ({...all, [id]: change(all[id] ?? [])}));
    update(thread => [...thread, {role: "user", content}, {role: "assistant", content: ""}]);
    setDrafts(all => ({...all, [id]: ""}));
    setError(null);
    setBusy(id);
    const request = new AbortController();
    controller.current = request;
    let answer = "";
    try {
      const response = await fetch(`${endpoint}/attempts/${attempt.id}/assistant`, {
        method: "POST",
        credentials: "same-origin",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({questionId: id, messages}),
        signal: request.signal,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        if (response.status === 503) setStatus(value => ({...value, available: false}));
        if (response.status === 429) setStatus(value => ({...value, remaining: 0}));
        if (response.status === 423) setStatus(value => ({...value, blocked: true}));
        throw new Failure(result?.error || "AI 도우미가 답하지 못했어요. 잠시 뒤에 다시 시도해 주세요.");
      }
      let warned = false;
      for await (const event of readEvents(response.body)) {
        if (Number.isInteger(event.remaining)) setStatus(value => ({...value, remaining: event.remaining}));
        if (event.type === "text") {
          answer += event.text;
          const now = answer;
          update(thread => [...thread.slice(0, -1), {role: "assistant", content: now}]);
        } else if (event.type === "warning") {
          // Not about studying: the AI did not answer, and the question counts as a warning.
          warned = true;
          setStatus(value => ({...value, warnings: event.warnings, blocked: event.blocked}));
          update(thread => [...thread.slice(0, -2), {role: "user", content, offTopic: true}, {role: "warning", content: event.message}]);
        } else if (event.type === "done" && event.turn) {
          // The server's signature on this answer: it goes back with the next question.
          const now = answer;
          update(thread => [...thread.slice(0, -1), {role: "assistant", content: now, sig: event.turn}]);
        } else if (event.type === "error") throw new Failure(event.message);
      }
      if (!answer && !warned) throw new Failure("AI 답변이 끊겼어요. 다시 물어봐 주세요.");
    } catch (failure) {
      const stopped = request.signal.aborted;
      if (!answer) {
        // Nothing came back: the question goes back into the box to send again.
        update(thread => thread.slice(0, -2));
        setDrafts(all => ({...all, [id]: all[id] || content}));
      }
      if (!stopped) setError({id, message: failure instanceof Failure ? failure.message : "AI 도우미에 연결하지 못했어요. 인터넷 연결을 확인해 주세요."});
    } finally {
      if (controller.current === request) controller.current = null;
      setBusy(null);
    }
  }

  const value = useMemo(() => available ? {ask, canAsk} : null, [available, ask, canAsk]);
  return <AssistantContext value={value}>
    {children}
    {available && withLauncher && !open && <button ref={launcher} type="button" className="qb-ai-launcher" onClick={event => ask(null, event.currentTarget)}>
      <Sparkles size={18} aria-hidden="true" /> AI 도우미
    </button>}
    {available && shown && current && <ChatPanel
      open={open} exam={exam} questions={questions} question={current} missed={missed(current)} thread={threads[current.id] ?? []}
      draft={drafts[current.id] ?? ""} setDraft={text => setDrafts(all => ({...all, [current.id]: text}))}
      busy={busy} error={error?.id === current.id ? error.message : ""} remaining={status.remaining} dailyLimit={status.dailyLimit}
      warnings={status.warnings ?? 0} warningLimit={status.warningLimit ?? WARNING_LIMIT} blocked={Boolean(status.blocked)}
      onPick={id => { setQuestionId(id); setError(null); }}
      onSend={send} onStop={() => controller.current?.abort()} onClose={close}
      onClear={() => { setThreads(all => ({...all, [current.id]: []})); setError(null); }}
    />}
  </AssistantContext>;
}

function suggestions(question, missed) {
  return [
    "풀이 과정을 알려 주세요",
    missed && "제 답은 왜 틀렸나요?",
    "핵심 개념만 정리해 주세요",
    "비슷한 문제를 하나 내 주세요",
  ].filter(Boolean);
}

function ChatPanel({open, exam, questions, question, missed, thread, draft, setDraft, busy, error, remaining, dailyLimit, warnings, warningLimit, blocked, onPick, onSend, onStop, onClose, onClear}) {
  const titleId = useId();
  const panel = useRef(null);
  const log = useRef(null);
  const input = useRef(null);
  const pinned = useRef(true);
  const index = exam.questions.findIndex(item => item.id === question.id);
  const number = questionNumber(question, index);
  const streaming = busy === question.id;
  const waiting = streaming && !thread.at(-1)?.content;
  const pdf = exam.format === "pdf";
  const closed = remaining === 0 || blocked;

  // On a phone the keyboard would cover the answers, so the box is focused only with a mouse or pen.
  useEffect(() => {
    if (!open) return;
    if (window.matchMedia?.("(pointer: coarse)").matches) panel.current?.focus();
    else input.current?.focus();
  }, [open, question.id]);

  // Follows the answer as it streams, unless the student has scrolled up to read.
  useEffect(() => {
    const box = log.current;
    if (box && pinned.current) box.scrollTop = box.scrollHeight;
  }, [thread, open, error]);

  useEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 140)}px`;
  }, [draft, open]);

  function submit(event) {
    event?.preventDefault();
    pinned.current = true;
    onSend(draft);
  }

  return <section ref={panel} className="qb-ai-panel" role="dialog" aria-labelledby={titleId} hidden={!open} tabIndex={-1}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        onClose();
      }
    }}>
    <header className="qb-ai-head">
      <span className="qb-ai-avatar" aria-hidden="true"><Sparkles size={17} /></span>
      <div>
        <h2 id={titleId}>AI 도우미</h2>
        <label className="qb-ai-question">
          <span className="qb-visually-hidden">물어볼 문항</span>
          <select value={question.id} onChange={event => onPick(event.target.value)}>
            {questions.map(item => <option key={item.id} value={item.id}>{questionNumber(item, exam.questions.indexOf(item))}번 문항</option>)}
          </select>
        </label>
      </div>
      {thread.length > 0 && <button type="button" className="qb-ai-icon-button" onClick={onClear} disabled={streaming} aria-label="대화 지우기" title="대화 지우기"><RotateCcw size={17} /></button>}
      <button type="button" className="qb-ai-icon-button" onClick={onClose} aria-label="AI 도우미 닫기" title="닫기 (Esc)"><X size={19} /></button>
    </header>
    <div ref={log} className="qb-ai-log" role="log" aria-busy={streaming} aria-label={`${number}번 문항 대화`}
      onScroll={event => {
        const box = event.currentTarget;
        pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      }}>
      <div className="qb-ai-message qb-ai-message-assistant qb-ai-welcome">
        <AiMarkdown text={`**${number}번 문항**에서 궁금한 점을 물어보세요.\n해설을 바탕으로 ==쉽고 짧게== 풀어 드릴게요.`} />
        {pdf && <p className="qb-ai-note">PDF 시험지는 AI가 문제 글을 읽지 못해요. 문제 내용을 같이 적어 주면 더 정확해요.</p>}
        <p className="qb-ai-note">문항과 교과 공부에 대한 질문만 받아요. 관계없는 질문은 경고를 받고, 경고가 {warningLimit}번 쌓이면 그날은 AI 도우미를 쓸 수 없어요.</p>
      </div>
      {thread.map((message, position) => message.role === "user"
        ? <div key={position} className={`qb-ai-message qb-ai-message-user${message.offTopic ? " qb-ai-off-topic" : ""}`}><p>{message.content}</p></div>
        : message.role === "warning"
          ? <div key={position} className="qb-ai-warning" role="alert"><TriangleAlert size={17} aria-hidden="true" /><p>{message.content}</p></div>
          : message.content
            ? <div key={position} className="qb-ai-message qb-ai-message-assistant"><AiMarkdown text={message.content} /></div>
            : null)}
      {waiting && <div className="qb-ai-message qb-ai-message-assistant qb-ai-typing" aria-label="AI가 답을 쓰는 중"><span /><span /><span /></div>}
      {error && <p className="qb-ai-error" role="alert">{error}</p>}
      {blocked && thread.at(-1)?.role !== "warning" && !error && <div className="qb-ai-warning qb-ai-blocked" role="status">
        <Ban size={17} aria-hidden="true" /><p>공부와 관계없는 질문으로 경고를 {warningLimit}번 받아 오늘은 AI 도우미를 쓸 수 없어요. 내일 다시 이용할 수 있어요.</p>
      </div>}
      {thread.length === 0 && !streaming && !blocked && <div className="qb-ai-suggestions" aria-label="질문 예시">
        {suggestions(question, missed).map(text => <button type="button" key={text} disabled={Boolean(busy) || closed} onClick={() => onSend(text)}>{text}</button>)}
      </div>}
    </div>
    <form className="qb-ai-compose" onSubmit={submit}>
      <label className="qb-visually-hidden" htmlFor={`${titleId}-input`}>질문</label>
      <textarea ref={input} id={`${titleId}-input`} rows={1} maxLength={MAX_MESSAGE_LENGTH} value={draft}
        placeholder={blocked ? "오늘은 AI 도우미를 쓸 수 없어요" : remaining === 0 ? "오늘 질문을 모두 썼어요" : `${number}번 문항에 대해 물어보세요`}
        disabled={closed}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            if (!busy) submit();
          }
        }} />
      {streaming
        ? <button type="button" className="qb-ai-send qb-ai-stop" onClick={onStop} aria-label="답변 멈추기" title="답변 멈추기"><Square size={14} fill="currentColor" /></button>
        : <button type="submit" className="qb-ai-send" disabled={!draft.trim() || Boolean(busy) || closed} aria-label="보내기" title="보내기 (Enter)"><ArrowUp size={18} /></button>}
    </form>
    <p className="qb-ai-foot">
      AI 답변은 틀릴 수 있어요 · {blocked ? "오늘은 사용 중지" : `오늘 ${Number.isInteger(remaining) ? `${remaining}/${dailyLimit}번 남음` : "질문 수 확인 중"}`}
      {warnings > 0 && !blocked && <b className="qb-ai-foot-warn"> · 경고 {warnings}/{warningLimit}</b>}
    </p>
  </section>;
}

// The "물어보기" button beside a question's explanation. Shown only while the helper is on.
export function AskAiButton({questionId}) {
  const assistant = useAiAssistant();
  if (!assistant?.canAsk(questionId)) return null;
  return <button type="button" className="qb-ai-ask" onClick={event => assistant.ask(questionId, event.currentTarget)}>
    <Sparkles size={15} aria-hidden="true" /> AI 도우미에게 물어보기
  </button>;
}
