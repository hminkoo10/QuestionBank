"use client";

import {createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState} from "react";
import {ArrowLeftRight, ArrowUp, Ban, RotateCcw, Sparkles, Square, TriangleAlert, X} from "lucide-react";
import AiMarkdown, {AiActions} from "./AiMarkdown.jsx";
import {namedCards, namedQuestions, readEvents} from "./aiAnswer.js";
import {chatCoversPage, flashElement, pointAt} from "./aiPoint.js";
import {speakText} from "./speech.js";
import {questionNumber} from "./examPresentation";
import {HISTORY_ANSWER_LENGTH, MAX_HISTORY_MESSAGES, QUESTION_HARD_LENGTH, WARNING_LIMIT} from "../lib/ai-options.js";
import {fitFrame, moveFrame, readFrame, resizeFrame} from "../lib/panel-frame.js";
import "./ai-assistant.css";

// The AI helper, like a support chat on a website. On an exam's results a small launcher at the
// bottom right and a "물어보기" button beside each explanation open a chat about one question;
// on a study material a button by its title opens a chat about that material.
// The AI, its model and key are set by an administrator; the browser only talks to this app.
// Its answers can act on the page (AiMarkdown.jsx): point at words of the question or material,
// move to another question, read a word aloud, pick cards to study or star, and set 확인 문제.

const questionElement = id => document.querySelector(`[data-question-id="${CSS.escape(id)}"]`);
const speak = text => speakText(text) || false;

const AssistantContext = createContext(null);

export const useAiAssistant = () => useContext(AssistantContext);

class Failure extends Error {}

// Earlier conversations come back from the server, each day under its date.
const dayFormat = new Intl.DateTimeFormat("ko-KR", {month: "long", day: "numeric", weekday: "short", timeZone: "Asia/Seoul"});
const offTopicNote = "공부와 관계없는 질문이라 답하지 않았어요.";
const newChatMap = source => Object.assign(Object.create(null), source);
const setChatValue = (source, id, value) => Object.assign(newChatMap(source), {[id]: value});

function historyMessages(turns) {
  const messages = [];
  let day = "";
  for (const turn of turns) {
    if (typeof turn?.question !== "string" || (turn.status !== "off_topic" && typeof turn.answer !== "string")) continue;
    const at = typeof turn.at === "string" ? Date.parse(turn.at) : NaN;
    if (Number.isFinite(at)) {
      const date = dayFormat.format(at);
      if (date !== day) messages.push({role: "day", content: date, restored: true});
      day = date;
    }
    if (turn.status === "off_topic") {
      messages.push({role: "user", content: turn.question, offTopic: true, restored: true}, {role: "warning", content: offTopicNote, restored: true});
    } else {
      messages.push({role: "user", content: turn.question, restored: true}, {role: "assistant", content: turn.answer, ...(turn.sig ? {sig: turn.sig} : {}), restored: true});
    }
  }
  return messages;
}

// Loads the asker's earlier conversations from `url` once it is set, into the chats not yet begun.
function useHistory(url, restore) {
  useEffect(() => {
    if (!url) return undefined;
    const request = new AbortController();
    fetch(url, {credentials: "same-origin", signal: request.signal})
      .then(response => response.ok ? response.json() : null)
      .then(result => !request.signal.aborted && result?.threads && restore(result.threads))
      .catch(() => {});
    return () => request.abort();
  }, [url, restore]);
}

// Whether the helper is on and what is left of today's questions, loaded once it may be shown.
function useAssistantStatus(visible) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!visible) return undefined;
    const request = new AbortController();
    fetch("/api/assistant", {credentials: "same-origin", signal: request.signal})
      .then(response => response.ok ? response.json() : null)
      .then(result => result && setStatus(result))
      .catch(() => {});
    return () => request.abort();
  }, [visible]);
  return [status, setStatus];
}

// The conversations, one for each question or material, and sending them to the server.
function useChats(setStatus) {
  const [threads, setThreads] = useState(newChatMap);
  const [drafts, setDrafts] = useState(newChatMap);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);

  // `notice` is a short line shown before the question, not sent: why it went to this chat.
  async function send(id, text, url, about = {}, notice = "") {
    const content = text.trim();
    if (!content || busy) return;
    // Off-topic questions, their warnings and the notices are not part of the conversation the AI sees.
    const history = (threads[id] ?? []).filter(message => (message.role === "user" || message.role === "assistant") && !message.offTopic);
    // Earlier messages go back shortened; the new question goes whole (the server checks its length).
    const messages = [...history.slice(1 - MAX_HISTORY_MESSAGES)
      .map(message => ({role: message.role, content: message.content.slice(0, HISTORY_ANSWER_LENGTH), ...(message.sig ? {sig: message.sig} : {})})),
    {role: "user", content}];
    const update = change => setThreads(all => setChatValue(all, id, change(all[id] ?? [])));
    // After an earlier day's conversation, today's questions go under today's date.
    const today = dayFormat.format(new Date());
    const lastDay = (threads[id] ?? []).findLast(message => message.role === "day")?.content;
    const opening = [...(lastDay && lastDay !== today ? [{role: "day", content: today}] : []), ...(notice ? [{role: "notice", content: notice}] : [])];
    update(thread => [...thread, ...opening, {role: "user", content}, {role: "assistant", content: ""}]);
    setDrafts(all => setChatValue(all, id, ""));
    setError(null);
    setBusy(id);
    const request = new AbortController();
    controller.current = request;
    let answer = "";
    try {
      const response = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({...about, messages}),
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
        if (event.type === "thinking") {
          // Claude thinks before it answers; the student sees that it is working on it.
          update(thread => [...thread.slice(0, -1), {role: "assistant", content: "", thinking: true}]);
        } else if (event.type === "text") {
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
        update(thread => thread.slice(0, -2 - opening.length));
        setDrafts(all => setChatValue(all, id, all[id] || content));
      }
      if (!stopped) setError({id, message: failure instanceof Failure ? failure.message : "AI 도우미에 연결하지 못했어요. 인터넷 연결을 확인해 주세요."});
    } finally {
      if (controller.current === request) controller.current = null;
      setBusy(null);
    }
  }

  // Earlier conversations from the server, for the chats with nothing in them yet.
  const restore = useCallback(saved => setThreads(all => {
    const next = newChatMap(all);
    for (const [id, turns] of Object.entries(saved)) {
      if (Object.hasOwn(all, id) || !Array.isArray(turns)) continue;
      const messages = historyMessages(turns);
      if (messages.length) next[id] = messages;
    }
    return next;
  }), []);

  // Clearing a chat also takes it out of the earlier conversations shown next time (`url`).
  async function clear(id, url) {
    setThreads(all => setChatValue(all, id, []));
    setError(null);
    try {
      const response = await fetch(url, {method: "DELETE", credentials: "same-origin"});
      if (!response.ok) throw new Failure();
    } catch {
      setError({id, message: "지난 대화를 지우지 못했어요. 다시 열면 다시 보일 수 있어요."});
    }
  }

  return {
    threads, drafts, busy, error, setError, send, restore, clear,
    stop: () => controller.current?.abort(),
    setDraft: (id, text) => setDrafts(all => setChatValue(all, id, text)),
  };
}

// The panel opens over the page; closing it puts the focus back on what opened it.
function usePanel() {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const opener = useRef(null);
  const launcher = useRef(null);
  const show = useCallback(from => {
    opener.current = from ?? null;
    setShown(true);
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    const target = opener.current?.isConnected ? opener.current : launcher.current;
    requestAnimationFrame(() => target?.focus());
  }, []);
  return {open, shown, show, close, launcher};
}

// The question on screen, of those marked with data-question-id that may be asked about: the one
// across the line a third of the way down the window, or else the one that shows the most of itself.
function questionInView(canAsk) {
  const line = window.innerHeight / 3;
  let best = null;
  let most = 0;
  for (const element of document.querySelectorAll("[data-question-id]")) {
    const id = element.dataset.questionId;
    if (!canAsk(id)) continue;
    const box = element.getBoundingClientRect();
    if (box.top <= line && box.bottom >= line) return id;
    const shown = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
    if (shown > most) {
      most = shown;
      best = id;
    }
  }
  return best;
}

// `askable` limits the questions that may be asked about (한 문제씩 풀기: those already checked),
// with `grades` their scores so far; without a launcher, only the buttons open the chat.
export function AiAssistantProvider({exam, attempt, endpoint, children, askable = null, grades: shownGrades = null, launcher: withLauncher = true}) {
  const visible = Boolean(endpoint && (attempt.resultsVisible || askable));
  const [status, setStatus] = useAssistantStatus(visible);
  const chats = useChats(setStatus);
  const {setError} = chats;
  const panel = usePanel();
  const {show} = panel;
  const [questionId, setQuestionId] = useState(null);
  const followPage = useRef(true);

  const available = visible && Boolean(status?.available);
  const route = `${endpoint}/attempts/${attempt.id}/assistant`;
  useHistory(available ? route : null, chats.restore);
  const grades = shownGrades ?? attempt.grades ?? {};
  const missed = question => Number.isFinite(grades[question.id]?.score) && grades[question.id].score < question.points;
  const askableKey = askable?.join(",") ?? null;
  const canAsk = useCallback(id => askableKey === null || askableKey.split(",").includes(id), [askableKey]);
  const questions = exam.questions.filter(item => canAsk(item.id));
  const current = questions.find(item => item.id === questionId) ?? questions.find(missed) ?? questions[0];
  const number = current && questionNumber(current, exam.questions.indexOf(current));

  // The launcher opens the chat on the question being looked at; a button, on its own question.
  const ask = useCallback((id, from) => {
    followPage.current = id == null;
    const chosen = id ?? questionInView(canAsk);
    if (chosen) setQuestionId(chosen);
    setError(null);
    show(from);
  }, [canAsk, setError, show]);

  // An empty chat opened from the launcher can follow the paper until its question is chosen.
  const fresh = Boolean(current) && !chats.threads[current.id]?.length && !chats.drafts[current.id] && !chats.busy;
  useEffect(() => {
    if (!panel.open || !fresh) return undefined;
    let frame = 0;
    const follow = event => {
      if (!followPage.current || event.target.closest?.(".qb-ai-panel")) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!followPage.current) return;
        const id = questionInView(canAsk);
        if (id) setQuestionId(id);
      });
    };
    document.addEventListener("scroll", follow, {passive: true, capture: true});
    return () => {
      document.removeEventListener("scroll", follow, {capture: true});
      cancelAnimationFrame(frame);
    };
  }, [panel.open, fresh, canAsk]);

  // "3번 문제 해설해 줘" from another question's chat goes to question 3's chat, which has its text.
  function sendAbout(text) {
    if (chats.busy || !text.trim()) return;
    const numbered = exam.questions.map((item, index) => ({id: item.id, number: questionNumber(item, index)}));
    const named = namedQuestions(text, numbered);
    const target = named.includes(current.id) ? null : exam.questions.find(item => item.id === named[0]);
    if (!target) {
      chats.send(current.id, text, route, {questionId: current.id});
      return;
    }
    const targetNumber = numbered.find(item => item.id === target.id).number;
    if (!canAsk(target.id)) {
      setError({id: current.id, message: `${targetNumber}번 문항은 답을 확인한 뒤에 AI 도우미에게 물어볼 수 있어요.`});
      return;
    }
    chats.setDraft(current.id, "");
    followPage.current = false;
    setQuestionId(target.id);
    chats.send(target.id, text, route, {questionId: target.id}, `${targetNumber}번 문항으로 바꿔서 물어볼게요.`);
  }

  // [[보기:…]] looks in the question first, then the rest of the page (a shared passage);
  // [[문항:3]] moves the page to question 3 and the chat with it, where it may be asked about.
  const close = panel.close;
  const actions = current && {
    point: quote => {
      const found = pointAt(quote, [questionElement(current.id), document.querySelector("main") ?? document.body]);
      if (found && chatCoversPage()) close();
      return found;
    },
    question: label => {
      const wanted = label.replace(/\s*번?\s*(?:문항|문제)?$/, "").trim();
      const index = exam.questions.findIndex((item, place) => String(questionNumber(item, place)) === wanted);
      const target = exam.questions[index];
      if (!target) return false;
      const moved = flashElement(questionElement(target.id));
      if (!canAsk(target.id)) return moved;
      followPage.current = false;
      setQuestionId(target.id);
      setError(null);
      if (chatCoversPage()) close();
      return true;
    },
    pronounce: speak,
  };

  const value = useMemo(() => available ? {ask, canAsk} : null, [available, ask, canAsk]);
  return <AssistantContext value={value}>
    {children}
    {available && withLauncher && !panel.open && <button ref={panel.launcher} type="button" className="qb-ai-launcher" onClick={event => ask(null, event.currentTarget)}>
      <Sparkles size={18} aria-hidden="true" /> AI 도우미
    </button>}
    {available && panel.shown && current && <ChatPanel
      open={panel.open} chatId={current.id} chats={chats} status={status} onClose={panel.close} actions={actions}
      onClear={() => chats.clear(current.id, `${route}?question=${encodeURIComponent(current.id)}`)}
      picker={<label className="qb-ai-question">
        <span className="qb-visually-hidden">물어볼 문항</span>
        <select value={current.id} onChange={event => {
          followPage.current = false;
          setQuestionId(event.target.value);
          setError(null);
        }}>
          {questions.map(item => <option key={item.id} value={item.id}>
            {questionNumber(item, exam.questions.indexOf(item))}번 문항{chats.threads[item.id]?.some(message => message.role === "user") ? " · 대화 있음" : ""}
          </option>)}
        </select>
      </label>}
      topic={`${number}번 문항`}
      welcome={`**${number}번 문항**에서 궁금한 점을 물어보세요.\n선생님처럼 ==개념부터 풀이 순서까지== 차근차근 알려 드리고, 문제의 근거를 화면에서 짚어 드리거나 확인 문제도 내 드릴게요.`}
      notes={exam.format === "pdf" ? ["PDF 시험지는 AI가 문제 글을 읽지 못해요. 문제 내용을 같이 적어 주면 더 정확해요."] : []}
      scope="문항과 교과 공부"
      suggestions={["풀이 과정을 차근차근 알려 주세요", missed(current) && "제 답은 왜 틀렸나요?", "필요한 개념부터 설명해 주세요", "확인 문제를 내 주세요"].filter(Boolean)}
      onSend={sendAbout}
    />}
  </AssistantContext>;
}

const materialHelp = {
  cards: {
    welcome: "카드로 ==바로 풀어 보는 퀴즈==를 내고, 헷갈리는 카드는 골라서 학습하거나 즐겨찾기에 담게 도와 드릴게요.",
    suggestions: ["이 카드들로 퀴즈를 내 주세요", "헷갈리기 쉬운 카드를 짚어 주세요", "잘 외우는 요령을 알려 주세요"],
  },
  passage: {suggestions: ["핵심 내용을 요약해 주세요", "어려운 낱말을 풀이해 주세요", "내용 확인 문제를 내 주세요"]},
  pdf: {suggestions: ["핵심 내용을 정리해 주세요", "중요한 개념을 쉽게 설명해 주세요", "확인 문제를 내 주세요"]},
  link: {suggestions: ["이 자료로 무엇을 공부하면 좋을까요?", "관련된 핵심 개념을 정리해 주세요"]},
  assignment: {
    welcome: "과제를 대신 써 주지는 않지만, ==무엇을 어떻게 하면 될지== 함께 잡아 드릴게요.",
    suggestions: ["과제에서 요구하는 것을 정리해 주세요", "어떻게 시작하면 좋을까요?", "제출 전에 점검할 것을 알려 주세요"],
  },
  notice: {suggestions: ["공지 내용을 짧게 정리해 주세요", "제가 준비할 것을 알려 주세요"]},
};

const cardHelp = {
  welcome: "이 카드의 ==어원, 뜻의 차이, 예문==을 물어보세요. 기억하기 쉬운 방법도 함께 찾아볼 수 있어요.",
  suggestions: ["이 단어의 어원을 알려 주세요", "뜻과 쓰임을 예문으로 설명해 주세요", "이 카드를 쉽게 외우는 방법을 알려 주세요"],
};

// Opens a chat about the material or the current study card when one is supplied. On a card set,
// `onStudyCards` and `onFavoriteCards` let the AI's buttons pick cards to study or star (card ids).
export function MaterialAiAssistant({material, route, card = null, enabled = true, onOpen, onStudyCards = null, onFavoriteCards = null}) {
  const [status, setStatus] = useAssistantStatus(true);
  const chats = useChats(setStatus);
  const panel = usePanel();
  useHistory(enabled && status?.available ? `${route}/assistant` : null, chats.restore);
  useEffect(() => {
    if (!enabled && panel.open) panel.close();
  }, [enabled, panel.open, panel.close]);
  if (!enabled || !status?.available) return null;
  const help = card ? cardHelp : materialHelp[material.type] ?? materialHelp.passage;
  const pick = value => namedCards(value, material.cards ?? []).map(item => item.id);
  const actions = {
    pronounce: speak,
    ...!card && material.content ? {point: quote => {
      const found = pointAt(quote, [document.querySelector(".qb-material-detail") ?? document.body]);
      if (found && chatCoversPage()) panel.close();
      return found;
    }} : {},
    ...!card && onStudyCards ? {study: value => {
      const ids = pick(value);
      if (!ids.length) return false;
      onStudyCards(ids);
      panel.close();
      return true;
    }} : {},
    ...!card && onFavoriteCards ? {favorite: async value => {
      const ids = pick(value);
      if (!ids.length) return false;
      await onFavoriteCards(ids);
      return true;
    }} : {},
  };
  const chatId = card ? `${material.id}:${card.id}` : material.id;
  const subject = card?.front ?? material.title;
  const notes = [
    material.type === "pdf" && material.fileName && (status.readsPdf
      ? "AI가 PDF 파일을 함께 읽고 답해요. 아주 긴 파일은 읽지 못해요."
      : "지금 AI는 PDF 파일을 읽지 못해요. 궁금한 부분을 같이 적어 주면 더 정확해요."),
    material.type === "link" && "AI는 링크 속 페이지를 열어 보지 못해요. 궁금한 내용을 같이 적어 주세요.",
  ].filter(Boolean);
  return <>
    <button ref={panel.launcher} type="button" className="qb-action qb-ai-open" aria-expanded={panel.open} onClick={event => {
      onOpen?.();
      panel.show(event.currentTarget);
    }}>
      <Sparkles size={15} aria-hidden="true" /> AI 도우미
    </button>
    {panel.shown && <ChatPanel
      key={chatId} open={panel.open} chatId={chatId} chats={chats} status={status} onClose={panel.close} actions={actions}
      onClear={() => chats.clear(chatId, `${route}/assistant${card ? `?card=${encodeURIComponent(card.id)}` : ""}`)}
      picker={<p className="qb-ai-subject" title={subject}>{subject}</p>}
      topic={card ? "이 카드" : "이 자료"}
      welcome={card ? help.welcome : `**이 자료**에서 궁금한 점을 물어보세요.\n${help.welcome ?? "선생님처럼 ==핵심부터 차근차근== 풀어 드릴게요."}`}
      notes={notes}
      scope={card ? "이 카드와 관련 공부" : "자료와 교과 공부"}
      suggestions={help.suggestions}
      onSend={text => chats.send(chatId, text, `${route}/assistant`, card ? {cardId: card.id} : undefined)}
    />}
  </>;
}

// On a wide screen the chat moves by its header and is sized from its edges and corners, and
// stays where it was put next time (a per-browser convenience). Double-clicking the header puts
// it back in the corner. A phone keeps it as a sheet from the bottom (ai-assistant.css).
const FRAME_KEY = "qb-ai-frame";
const EDGES = ["n", "e", "s", "w", "nw", "ne", "sw", "se"];
// The room a fixed box has: the window less its scrollbar. (With the page's stable scrollbar
// gutter, documentElement.clientWidth still counts the scrollbar in.)
function viewport() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;inset:0;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  const {width, height} = probe.getBoundingClientRect();
  probe.remove();
  return {width, height};
}
const floating = () => window.matchMedia?.("(min-width: 641px)").matches ?? true;
const controls = "button, select, input, textarea, a, label";

function storedFrame() {
  try {
    return readFrame(JSON.parse(window.localStorage.getItem(FRAME_KEY)));
  } catch {
    return null;
  }
}

function storeFrame(frame) {
  try {
    if (frame) window.localStorage.setItem(FRAME_KEY, JSON.stringify(frame));
    else window.localStorage.removeItem(FRAME_KEY);
  } catch {
    // Without storage the chat is put back in the corner next time.
  }
}

const frameStyle = frame => ({"--qb-ai-x": `${frame.x}px`, "--qb-ai-y": `${frame.y}px`, "--qb-ai-w": `${frame.width}px`, "--qb-ai-h": `${frame.height}px`});

function usePanelFrame(panel) {
  const [frame, setFrame] = useState(null);
  const placed = frame !== null;
  useEffect(() => {
    const saved = storedFrame();
    if (saved) setFrame(fitFrame(saved, viewport()));
  }, []);
  useEffect(() => {
    if (!placed) return undefined;
    const fit = () => setFrame(value => value && fitFrame(value, viewport()));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [placed]);

  // While the pointer moves, the panel is restyled directly; the frame is kept once it lets go.
  function drag(event, edge = null) {
    const element = panel.current;
    if (event.button !== 0 || !element || !floating()) return;
    if (!edge && event.target.closest(controls)) return;
    event.preventDefault();
    const box = element.getBoundingClientRect();
    const start = {x: box.left, y: box.top, width: box.width, height: box.height};
    const from = {x: event.clientX, y: event.clientY};
    const handle = event.currentTarget;
    const root = document.documentElement;
    const view = viewport();
    let latest = null;
    handle.setPointerCapture?.(event.pointerId);
    root.dataset.qbAiDrag = edge ?? "move";
    const move = moved => {
      const dx = moved.clientX - from.x;
      const dy = moved.clientY - from.y;
      latest = edge ? resizeFrame(start, edge, dx, dy, view) : moveFrame(start, dx, dy, view);
      for (const [name, value] of Object.entries(frameStyle(latest))) element.style.setProperty(name, value);
      element.dataset.placed = "";
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      delete root.dataset.qbAiDrag;
      if (!latest) return;
      setFrame(latest);
      storeFrame(latest);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  function reset(event) {
    if (event.target.closest(controls) || !placed) return;
    setFrame(null);
    storeFrame(null);
  }

  return {frame, drag, reset};
}

function ChatPanel({open, chatId, chats, status, picker, topic, welcome, notes, scope, suggestions, actions = null, onSend, onClear, onClose}) {
  const titleId = useId();
  const panel = useRef(null);
  const {frame, drag, reset} = usePanelFrame(panel);
  const log = useRef(null);
  const input = useRef(null);
  const pinned = useRef(true);
  const thread = chats.threads[chatId] ?? [];
  const draft = chats.drafts[chatId] ?? "";
  const error = chats.error?.id === chatId ? chats.error.message : "";
  const busy = chats.busy;
  const streaming = busy === chatId;
  const waiting = streaming && !thread.at(-1)?.content;
  const {remaining, dailyLimit} = status;
  const warnings = status.warnings ?? 0;
  const warningLimit = status.warningLimit ?? WARNING_LIMIT;
  const blocked = Boolean(status.blocked);
  const closed = remaining === 0 || blocked;
  // The longest question the administrator allows (null: no limit, only the request's size cap).
  // Counted as the server counts it; a long paste is kept whole and only sending waits.
  const limit = status.questionLength === null ? status.questionHardLength ?? QUESTION_HARD_LENGTH : status.questionLength;
  const length = draft.trim().length;
  const over = Number.isInteger(limit) && length > limit;
  const counting = Number.isInteger(limit) && length >= limit * .8;
  // What the answers' buttons and 확인 문제 can do; a 확인 문제 asks its follow-up in this chat.
  const answerActions = {...actions, busy: Boolean(busy) || closed, ask: text => !busy && !closed && onSend(text)};

  // On a phone the keyboard would cover the answers, so the box is focused only with a mouse or pen.
  useEffect(() => {
    if (!open || panel.current?.contains(document.activeElement)) return;
    if (window.matchMedia?.("(pointer: coarse)").matches) panel.current?.focus({preventScroll: true});
    else input.current?.focus({preventScroll: true});
  }, [open, chatId]);

  // Follows the answer as it streams, unless the student has scrolled up to read.
  useEffect(() => { pinned.current = true; }, [chatId]);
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
    if (over) return;
    pinned.current = true;
    onSend(draft);
  }

  return <section ref={panel} className="qb-ai-panel" role="dialog" aria-labelledby={titleId} hidden={!open} tabIndex={-1}
    data-placed={frame ? "" : undefined} style={frame ? frameStyle(frame) : undefined}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        onClose();
      }
    }}>
    {EDGES.map(edge => <span key={edge} className="qb-ai-grip" data-edge={edge} aria-hidden="true" onPointerDown={event => drag(event, edge)} />)}
    <header className="qb-ai-head" title="끌어서 옮기기 · 가장자리를 끌면 크기 조절 · 두 번 누르면 원래 자리로"
      onPointerDown={event => drag(event)} onDoubleClick={reset}>
      <span className="qb-ai-avatar" aria-hidden="true"><Sparkles size={17} /></span>
      <div>
        <h2 id={titleId}>AI 도우미</h2>
        {picker}
      </div>
      {thread.length > 0 && <button type="button" className="qb-ai-icon-button" disabled={streaming} aria-label="대화 지우기" title="대화 지우기"
        onClick={() => window.confirm(`${topic} 대화를 지울까요? 지운 대화는 다시 볼 수 없어요.`) && onClear()}><RotateCcw size={17} /></button>}
      <button type="button" className="qb-ai-icon-button" onClick={onClose} aria-label="AI 도우미 닫기" title="닫기 (Esc)"><X size={19} /></button>
    </header>
    <div ref={log} className="qb-ai-log" role="log" aria-busy={streaming} aria-label={`${topic} 대화`}
      onScroll={event => {
        const box = event.currentTarget;
        pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      }}>
      <div className="qb-ai-message qb-ai-message-assistant qb-ai-welcome">
        <AiMarkdown text={welcome} />
        {notes.map(note => <p key={note} className="qb-ai-note">{note}</p>)}
        <p className="qb-ai-note">{scope}에 대한 질문만 받아요. 관계없는 질문은 경고를 받고, 경고가 {warningLimit}번 쌓이면 그날은 AI 도우미를 쓸 수 없어요.</p>
      </div>
      {thread.map((message, position) => message.role === "user"
        ? <div key={position} className={`qb-ai-message qb-ai-message-user${message.offTopic ? " qb-ai-off-topic" : ""}`}><p>{message.content}</p></div>
        : message.role === "warning"
          ? <div key={position} className="qb-ai-warning" role={message.restored ? undefined : "alert"}><TriangleAlert size={17} aria-hidden="true" /><p>{message.content}</p></div>
        : message.role === "notice"
          ? <p key={position} className="qb-ai-notice" role="status"><ArrowLeftRight size={14} aria-hidden="true" /> {message.content}</p>
        : message.role === "day"
          ? <p key={position} className="qb-ai-day"><span>{message.content}</span></p>
          : message.content
            ? <div key={position} className="qb-ai-message qb-ai-message-assistant"><AiActions value={answerActions}><AiMarkdown text={message.content} /></AiActions></div>
            : null)}
      {waiting && (thread.at(-1)?.thinking
        ? <div className="qb-ai-message qb-ai-message-assistant qb-ai-typing qb-ai-thinking" role="status"><span /><span /><span /><em>생각하는 중…</em></div>
        : <div className="qb-ai-message qb-ai-message-assistant qb-ai-typing" aria-label="AI가 답을 쓰는 중"><span /><span /><span /></div>)}
      {error && <p className="qb-ai-error" role="alert">{error}</p>}
      {blocked && thread.at(-1)?.role !== "warning" && !error && <div className="qb-ai-warning qb-ai-blocked" role="status">
        <Ban size={17} aria-hidden="true" /><p>공부와 관계없는 질문으로 경고를 {warningLimit}번 받아 오늘은 AI 도우미를 쓸 수 없어요. 내일 다시 이용할 수 있어요.</p>
      </div>}
      {thread.length === 0 && !streaming && !blocked && <div className="qb-ai-suggestions" aria-label="질문 예시">
        {suggestions.map(text => <button type="button" key={text} disabled={Boolean(busy) || closed} onClick={() => onSend(text)}>{text}</button>)}
      </div>}
    </div>
    <form className="qb-ai-compose" onSubmit={submit}>
      <label className="qb-visually-hidden" htmlFor={`${titleId}-input`}>질문</label>
      <textarea ref={input} id={`${titleId}-input`} rows={1} value={draft} aria-invalid={over || undefined}
        aria-describedby={counting ? `${titleId}-count` : undefined}
        placeholder={blocked ? "오늘은 AI 도우미를 쓸 수 없어요" : remaining === 0 ? "오늘 질문을 모두 썼어요" : `${topic}에 대해 물어보세요`}
        disabled={closed}
        onChange={event => chats.setDraft(chatId, event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            if (!busy) submit();
          }
        }} />
      {streaming
        ? <button type="button" className="qb-ai-send qb-ai-stop" onClick={chats.stop} aria-label="답변 멈추기" title="답변 멈추기"><Square size={14} fill="currentColor" /></button>
        : <button type="submit" className="qb-ai-send" disabled={!draft.trim() || Boolean(busy) || closed || over} aria-label="보내기" title={over ? "질문이 너무 길어요" : "보내기 (Enter)"}><ArrowUp size={18} /></button>}
    </form>
    {counting && !closed && <p id={`${titleId}-count`} className="qb-ai-count" data-over={over || undefined} aria-live="polite">
      {over && <span>질문이 너무 길어요. {(length - limit).toLocaleString("ko-KR")}자를 줄이면 보낼 수 있어요 · </span>}
      <b>{length.toLocaleString("ko-KR")}</b> / {limit.toLocaleString("ko-KR")}자
    </p>}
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
