"use client";

import {createContext, useContext, useEffect, useMemo, useState} from "react";
import {ArrowRight, BookOpen, ChartSpline, Check, CircleHelp, MapPin, Star, Volume2, X} from "lucide-react";
import {ExamInline} from "./examPresentation.jsx";
import {answerBlocks, answerGraph, flowSteps, parseBlocks, parseQuiz, splitActions, splitMarks} from "./aiAnswer.js";
import {answerMatches} from "../lib/card-answers.js";
import {POINT_EVENT, clearPoint, pointedQuote} from "./aiPoint.js";

// Renders the AI helper's answers: the blocks from aiAnswer.js, with ==marks== as a
// highlighter and the exam's own inline markup (math, bold, code, underline). Tables, graphs
// (drawn as on the exam) and flow charts let the AI show what words explain less easily.
// What the AI can do on the student's screen comes in through AiActions: each kind of button
// (point, question, pronounce, study, favorite) works only where the chat supplies it, and shows
// as plain text elsewhere; `ask` sends a follow-up question from a 확인 문제.

export const AiActions = createContext(null);

function Marked({text}) {
  return splitMarks(text).map((part, index) => part.mark
    ? <mark key={index}><ExamInline text={part.text} /></mark>
    : <ExamInline key={index} text={part.text} />);
}

function Inline({text}) {
  return splitActions(text).map((part, index) => part.action
    ? <ActionButton key={index} kind={part.action} value={part.value} />
    : <Marked key={index} text={part.text} />);
}

const clip = (text, size) => text.length > size ? `${text.slice(0, size - 1)}…` : text;
const cardCount = value => value.split("|").filter(item => item.trim()).length;

function actionLabel(kind, value) {
  switch (kind) {
    case "point": return {Icon: MapPin, label: `「${clip(value, 26)}」`, title: "화면에서 찾아 짚어 보기", plain: `「${value}」`};
    case "question": {
      const number = value.replace(/\s*번?\s*(?:문항|문제)?$/, "");
      return {Icon: ArrowRight, label: `${number}번 문항으로`, title: `${number}번 문항으로 이동해 물어보기`, plain: `${number}번 문항`};
    }
    case "pronounce": return {Icon: Volume2, label: clip(value, 30), title: `${value} 발음 듣기`, plain: value};
    case "study": return {Icon: BookOpen, label: `이 카드 ${cardCount(value)}장 학습하기`, title: value.split("|").join(", "), plain: value.split("|").join(", ")};
    default: return {Icon: Star, label: `즐겨찾기에 담기 (${cardCount(value)}장)`, title: value.split("|").join(", "), plain: value.split("|").join(", ")};
  }
}

const doneText = {point: "찾았어요", question: "이동했어요", study: "골랐어요", favorite: "담았어요"};
const missText = {point: "화면에서 찾지 못했어요", question: "이동할 수 없어요", study: "카드를 찾지 못했어요", favorite: "카드를 찾지 못했어요"};

// Whether `quote` is the one highlighted on the page now (aiPoint.js), kept up as the mark comes and goes.
function usePointed(kind, quote) {
  const [pointed, setPointed] = useState(false);
  useEffect(() => {
    if (kind !== "point") return undefined;
    const sync = () => setPointed(pointedQuote() === quote);
    sync();
    window.addEventListener(POINT_EVENT, sync);
    return () => window.removeEventListener(POINT_EVENT, sync);
  }, [kind, quote]);
  return pointed;
}

function ActionButton({kind, value}) {
  const actions = useContext(AiActions);
  const [state, setState] = useState(null);
  const pointed = usePointed(kind, value);
  const {Icon, label, title, plain} = actionLabel(kind, value);
  const run = actions?.[kind];
  if (!run) return <b className="qb-ai-action-text">{plain}</b>;
  async function press() {
    // A second press takes the highlighter off again.
    if (pointed) {
      clearPoint();
      setState(null);
      return;
    }
    setState("busy");
    try {
      const result = await run(value);
      setState(result === false ? "missing" : kind === "pronounce" || kind === "point" ? null : "done");
    } catch {
      setState("error");
    }
  }
  const note = pointed ? "다시 누르면 지워요" : state === "done" ? doneText[kind] : state === "missing" ? missText[kind] : state === "error" ? "하지 못했어요" : "";
  return <button type="button" className="qb-ai-action" data-kind={kind} data-state={pointed ? "pointed" : state ?? undefined}
    aria-pressed={kind === "point" ? pointed : undefined} title={pointed ? "형광펜 지우기" : note || title}
    disabled={state === "busy"} onClick={press}>
    <Icon size={13} aria-hidden="true" /><span>{label}</span>
    {note && <small role="status"> · {note}</small>}
  </button>;
}

// A 확인 문제: choices to press, or a box to type the answer in. The key and the explanation
// show only once answered; a missed one offers to ask why, a right one to ask for another.
function Quiz({text, closed}) {
  const actions = useContext(AiActions);
  const [picked, setPicked] = useState(null);
  const [typed, setTyped] = useState("");
  const quiz = parseQuiz(text);
  if (!closed) return <div className="qb-ai-quiz qb-ai-quiz-pending" role="status"><CircleHelp size={16} aria-hidden="true" /> 확인 문제를 만드는 중…</div>;
  if (!quiz.valid) return <pre><code>{text}</code></pre>;
  const choice = quiz.choices.length > 0;
  const answered = picked != null;
  const right = answered && (choice ? quiz.correct.includes(picked) : quiz.answers.some(answer => answerMatches(picked, answer)));
  const key = choice ? quiz.correct.map(index => quiz.choices[index].mark).join(", ") : quiz.answers.join(" 또는 ");
  const mine = choice ? quiz.choices[picked]?.mark : picked;
  const busy = Boolean(actions?.busy);
  return <div className="qb-ai-quiz" data-result={answered ? (right ? "right" : "wrong") : undefined}>
    <p className="qb-ai-quiz-label"><CircleHelp size={14} aria-hidden="true" /> 확인 문제</p>
    <div className="qb-ai-quiz-question"><Blocks blocks={parseBlocks(quiz.question.split("\n"))} /></div>
    {choice ? <div className="qb-ai-quiz-choices" role="group" aria-label="선지">
      {quiz.choices.map((item, index) => {
        const state = !answered ? undefined : quiz.correct.includes(index) ? "right" : picked === index ? "wrong" : "dim";
        return <button type="button" key={index} data-state={state} aria-pressed={picked === index} disabled={answered} onClick={() => setPicked(index)}>
          <span className="qb-ai-quiz-mark">{item.mark}</span><span><Inline text={item.text} /></span>
          {state === "right" && <Check size={15} aria-label="정답" />}{state === "wrong" && <X size={15} aria-label="오답" />}
        </button>;
      })}
    </div> : <form className="qb-ai-quiz-entry" onSubmit={event => {
      event.preventDefault();
      if (typed.trim()) setPicked(typed.trim());
    }}>
      <input value={typed} onChange={event => setTyped(event.target.value)} disabled={answered} aria-label="답 입력" placeholder="답을 입력하세요" autoComplete="off" />
      {!answered && <button type="submit" disabled={!typed.trim()}>확인</button>}
    </form>}
    {answered && <div className="qb-ai-quiz-feedback" role="status">
      <p><strong>{right ? "정답이에요!" : `아쉬워요. 정답은 ${key}예요.`}</strong></p>
      {quiz.explanation && <Blocks blocks={parseBlocks(quiz.explanation.split("\n"))} />}
      {actions?.ask && <div className="qb-ai-quiz-next">
        {!right && <button type="button" disabled={busy} onClick={() => actions.ask(`확인 문제 "${clip(quiz.question.replace(/\$/g, "").replace(/\s+/g, " "), 60)}"에서 ${choice ? `${mine}번을 골랐는데` : `"${mine}"라고 답했는데`} 틀렸어요. 왜 틀렸는지 설명해 주세요.`)}>왜 틀렸는지 물어보기</button>}
        <button type="button" disabled={busy} onClick={() => actions.ask(right ? "맞혔어요! 비슷한 확인 문제를 하나 더 내 주세요." : "비슷한 확인 문제를 하나 더 내 주세요.")}>비슷한 문제 더 풀기</button>
      </div>}
    </div>}
  </div>;
}

// A graph appears once its block has closed, so a half-written one does not flicker in. A block
// with no line the graph markup reads is shown as written.
function Graph({text, closed}) {
  const svg = useMemo(() => closed ? answerGraph(text) : null, [text, closed]);
  if (!closed) return <div className="qb-ai-figure-pending" role="status"><ChartSpline size={16} aria-hidden="true" /> 그래프를 그리는 중…</div>;
  if (!svg) return <pre><code>{text}</code></pre>;
  return <figure className="qb-ai-graph" role="img" aria-label={`그래프: ${text.split("\n").filter(line => line.trim()).join(", ")}`}
    dangerouslySetInnerHTML={{__html: svg}} />;
}

// Steps joined by arrows, filled in as they stream.
function Flow({text}) {
  const steps = flowSteps(text);
  if (!steps.length) return null;
  return <ol className="qb-ai-flow" aria-label="흐름도">
    {steps.map((step, index) => <li key={index}>
      {step.name && <span className="qb-ai-flow-name"><Inline text={step.name} /></span>}
      <span><Inline text={step.text} /></span>
    </li>)}
  </ol>;
}

function Block({block}) {
  switch (block.type) {
    case "heading": return <p className="qb-ai-md-heading"><Inline text={block.text} /></p>;
    case "rule": return <hr />;
    case "code": return <pre><code>{block.text}</code></pre>;
    case "quiz": return <Quiz text={block.text} closed={block.closed} />;
    case "graph": return <Graph text={block.text} closed={block.closed} />;
    case "flow": return <Flow text={block.text} />;
    case "quote": return <blockquote><Blocks blocks={block.children} /></blockquote>;
    case "table": return <div className="qb-ai-md-table"><table>
      {block.head && <thead><tr>{block.head.map((cell, index) => <th key={index} scope="col"><Inline text={cell} /></th>)}</tr></thead>}
      <tbody>{block.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}><Inline text={cell} /></td>)}</tr>)}</tbody>
    </table></div>;
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return <Tag start={block.ordered && block.start !== 1 ? block.start : undefined}>
        {block.items.map((item, index) => <li key={index}><Inline text={item.text} />{item.children.length > 0 && <Blocks blocks={item.children} />}</li>)}
      </Tag>;
    }
    default: return <p><Inline text={block.text} /></p>;
  }
}

function Blocks({blocks}) {
  return blocks.map((block, index) => <Block key={index} block={block} />);
}

export default function AiMarkdown({text}) {
  return <div className="qb-ai-md"><Blocks blocks={answerBlocks(text)} /></div>;
}
