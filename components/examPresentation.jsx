"use client";

import {Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
// The 명조 face exam papers are set in. Split by unicode range, so a page loads only the
// letters it shows; imported here so it comes with the exam screens, not the whole app.
import "@fontsource-variable/noto-serif-kr";
import "@fontsource/stix-two-math/latin-400.css";
// The code face; Korean in strings and comments falls back to the site's Noto Sans KR.
import "@fontsource-variable/jetbrains-mono";
import "./old-hangul.css";
import {codeBlockInfo, codeLines} from "../lib/code-highlight.js";
import ReadingPassage, {InkSurface, ReviewInkSurface, readReviewedInk} from "./ReadingPassage.jsx";
import {reducedMotion} from "./motion.js";
import {fitLines, unfitLines} from "./lineFit.js";
import {CHOICE_MARKS, choiceColumns, isBlock, parseExamMarkup, plainExamText, subscriptGap} from "../lib/exam-markup.js";
import {renderExamMath} from "../lib/exam-math.js";
import {graphSvg} from "../lib/exam-graph.js";

export const SUBJECTS = ["국어", "영어", "수학", "사회", "과학", "프로그래밍"];
export const TYPES = {
  single: "객관식",
  multiple: "복수 선택",
  short: "단답형",
  essay: "서술형",
  code: "코드 작성",
};
export const RELEASES = {immediate: "제출 직후", deadline: "시험 종료 후", manual: "교사가 공개할 때"};
export const NUMBERS = CHOICE_MARKS;
export const method = (method, body) => ({method, body});
const dateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

export function dateText(value) {
  return value ? dateFormat.format(new Date(value)) : "설정 없음";
}

// One-line preview of a prompt for lists: drops math, code, underline and bold markers
// so "$f(1)$의 __값__은?" reads as "f(1)의 값은?".
export const plainPreview = plainExamText;

const shortDateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit",
});

export function shortDateText(value) {
  return shortDateFormat.format(new Date(value));
}

// Exam text sets inline math large, as a CSAT paper does; a line of chat keeps it small (ExamInline).
const LargeMath = createContext(true);

function MathText({value, displayMode}) {
  const large = useContext(LargeMath);
  try {
    return <span dangerouslySetInnerHTML={{__html: renderExamMath(value, {display: displayMode, large, throwOnError: true})}} />;
  } catch {
    return <span className="qb-exam-math-error">{value}</span>;
  }
}

// A fence with a language is drawn as a code editor (a tab, line numbers, colours), ```출력 as a
// terminal. The tab and line numbers are CSS-generated and the line breaks stay in the DOM as
// hidden text, so the block's text, and with it every saved highlight offset, is the code itself.
function CodeBlock({info, value}) {
  const block = codeBlockInfo(info);
  const lines = useMemo(() => block.kind === "editor" ? codeLines(value, block.language) : [], [block.kind, block.language, value]);
  if (block.kind === "plain") return <pre><code>{value}</code></pre>;
  if (block.kind === "terminal") return <pre className="qb-code qb-code-terminal" data-label={block.label}><code>{value}</code></pre>;
  return <pre className="qb-code qb-code-editor" data-label={block.label} data-language={block.languageName ?? undefined}
    style={{"--qb-code-digits": String(lines.length).length}}>
    <code className="hljs">{lines.map((html, index) => <Fragment key={index}>
      {index > 0 && <span className="qb-code-break">{"\n"}</span>}
      <span className="qb-code-line" dangerouslySetInnerHTML={{__html: html}} />
    </Fragment>)}</code>
  </pre>;
}

const subscriptStyle = {display: "inline-block", whiteSpace: "nowrap", textIndent: 0};
const subscriptDigitsStyle = {fontFamily: '"STIX Two Math", serif'};
const subscriptParts = new RegExp(`([₀-₉]+|${subscriptGap}+)`, "u");
const conjoiningHangul = /[\u1100-\u11ff\u302e-\u302f\ua960-\ua97c\ud7b0-\ud7c6\ud7cb-\ud7fb]/u;
const hanRuns = /((?:\p{Script=Han}[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]*)+)/gu;

// Each word and each run of spaces is a span of its own, so the screen can set a line's letters
// and spaces (see lineFit.js); typed line breaks stay plain text.
const wordRuns = /( +|\n+)/;
const words = (value, key) => value.split(wordRuns).map((part, index) => !part || part[0] === "\n" ? part
  : <span className={part[0] === " " ? "qb-s" : "qb-w"} key={key + "." + index}>{part}</span>);

// A precomposed syllable can take an archaic final or tone mark, so the whole text run
// must be able to use one face. Keep the text itself intact for copying and saved highlights.
function textRun(value, key, leading = null) {
  const parts = value.split(hanRuns);
  return <span key={key} className={conjoiningHangul.test(value) ? "qb-exam-old-hangul" : undefined}>{leading}{parts.map((part, index) =>
    index % 2 ? <span className="qb-exam-han" key={index}>{part}</span> : words(part, index))}</span>;
}

// `paras` sets the lines inside a [A] region as the passage's own paragraphs.
function markupNode(token, key, paras = false) {
  switch (token.type) {
    case "pre": return <CodeBlock key={key} info={token.info} value={token.value} />;
    case "box": return <div className={"qb-exam-box" + (token.label ? "" : " qb-exam-box-plain")} key={key}>
      {token.label && <span className="qb-exam-box-label">&lt;{token.label}&gt;</span>}<div>{markupNodes(token.children)}</div>
    </div>;
    // The bracket and its label are drawn by CSS, so the passage's text (and every saved highlight offset) is only the passage.
    case "region": return <div className={"qb-exam-region" + (token.side === "left" ? " qb-exam-region--left" : "")} data-label={`[${token.label}]`} key={key}>
      <div className="qb-exam-region-body">{paras ? paragraphNodes(token.children) : markupNodes(token.children)}</div>
    </div>;
    case "align": return <div className={"qb-exam-align qb-exam-align-" + token.align} key={key}>{markupNodes(token.children)}</div>;
    case "graph": return <div className="qb-exam-graph" key={key} dangerouslySetInnerHTML={{__html: graphSvg(token.source)}} />;
    case "inlinebox": return <span className={"qb-exam-inline-box" + (token.blank ? " qb-exam-inline-blank" : "")} key={key}>{markupNodes(token.children)}</span>;
    case "dots": return <em className="qb-exam-dots" key={key}>{markupNodes(token.children)}</em>;
    case "math": return <MathText key={key} value={token.value} displayMode={token.display} />;
    case "subscript": return <span className="qb-exam-subscript" style={subscriptStyle} key={key}>
      {token.value.split(subscriptParts).map((part, index) => {
        if (index % 2 === 0) return part;
        // Bundle one face for every subscript digit; retain hidden gaps for saved highlight offsets.
        return /^[₀-₉]/u.test(part) ? <span className="qb-exam-subscript-digits" style={subscriptDigitsStyle} key={index}>{part}</span> : <span hidden key={index}>{part}</span>;
      })}
    </span>;
    case "code": return <code key={key}>{token.value}</code>;
    case "underline": return <u key={key}>{markupNodes(token.children)}</u>;
    case "bold": return <strong key={key}>{markupNodes(token.children)}</strong>;
    default: return textRun(token.value, key);
  }
}

// The line break typed after a display formula ("$$…$$\n이어지는 글") would leave an empty line
// under it; it stays in the DOM, so text offsets do not move, but is not shown.
const breakAfterMath = (token, previous) => token.type === "text" && previous?.type === "math" && previous.display && token.value.startsWith("\n");
const hiddenBreak = <span className="qb-exam-math-break">{"\n"}</span>;

function markupNodes(tokens, offset = 0) {
  return tokens.map((token, index) => breakAfterMath(token, tokens[index - 1])
    ? textRun(token.value.slice(1), offset + index, hiddenBreak)
    : markupNode(token, offset + index));
}

// Exam markup inside a line of other text (math, bold, code, underline), as in an AI helper's answer.
export function ExamInline({text}) {
  return <LargeMath value={false}>{markupNodes(parseExamMarkup(text))}</LargeMath>;
}

// A passage set as paragraphs, one per source line, so prose can indent each paragraph's first
// line as a printed paper does. The line breaks stay in the DOM between the paragraphs, so
// character offsets (saved highlights) are the same as for the text set in one block.
function paragraphNodes(tokens) {
  const nodes = [];
  let line = [];
  let flush = false;
  let afterBreak = false;
  let key = 0;
  // A line left empty by a blank line in the source still takes a line; the empty end of the text does not.
  const close = (end) => {
    if (line.length || (afterBreak && !end)) {
      nodes.push(<span className={"qb-exam-para" + (flush ? " qb-exam-para-flush" : "")} key={key++}>{line}</span>);
    }
    line = [];
    flush = false;
  };
  tokens.forEach((token, position) => {
    if (token.type === "text") {
      let value = token.value;
      if (breakAfterMath(token, tokens[position - 1])) {
        line.push(<span key={key++}>{hiddenBreak}</span>);
        value = value.slice(1);
      }
      value.split("\n").forEach((part, index) => {
        if (index > 0) {
          close(false);
          nodes.push("\n");
          afterBreak = true;
        }
        if (!part) return;
        // A line the author started with spaces keeps them instead of the indent.
        if (!line.length && /^[\s\u3000]/.test(part)) flush = true;
        line.push(textRun(part, key++));
      });
    } else if (isBlock(token)) {
      close(true);
      nodes.push(markupNode(token, key++, true));
      afterBreak = false;
    } else line.push(markupNode(token, key++));
  });
  close(true);
  return nodes;
}

// Mostly Latin letters (an English passage or choice): spaced by words, not kept whole like Korean.
const isLatin = text => (text.match(/[A-Za-z]/g) ?? []).length > (text.match(/[가-힣]/g) ?? []).length;

// Prose indents its paragraphs; a poem (short lines) is set flush left, line by line.
function isProse(text) {
  const lines = text.split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("```"));
  return lines.length > 0 && lines.reduce((sum, line) => sum + line.length, 0) / lines.length >= 40;
}

// `passage` sets the text as paragraphs; `trailing` (a question's score) follows the question
// sentence, ahead of any <보기> box or code block under it.
export function ExamText({children, passage = false, trailing = null}) {
  const text = String(children ?? "");
  const tokens = parseExamMarkup(text);
  let nodes;
  if (passage) nodes = paragraphNodes(tokens);
  else if (trailing) {
    const box = tokens.findIndex(isBlock);
    const split = box > 0 ? box : tokens.length;
    nodes = [...markupNodes(tokens.slice(0, split)), <Fragment key="trailing">{trailing}</Fragment>, ...markupNodes(tokens.slice(split), split)];
  } else nodes = markupNodes(tokens);
  const className = ["qb-exam-text", isLatin(text) && "qb-exam-latin", passage && "qb-exam-paras", passage && isProse(text) && "qb-exam-prose"].filter(Boolean).join(" ");
  const ref = useRef(null);
  useLineFit(ref);
  return <div className={className} ref={ref}>{nodes}</div>;
}

// Sets the text's lines (lineFit.js) once it is laid out, and again whenever its width, its size,
// its text or a font it uses changes.
function useLineFit(ref) {
  useLayoutEffect(() => {
    const block = ref.current;
    if (!block || typeof ResizeObserver === "undefined") return undefined;
    let size = "";
    let frame = 0;
    // Fitting changes the text's height, never its width or size: that is no reason to fit it again.
    const fit = (force) => {
      const now = block.clientWidth + " " + getComputedStyle(block).fontSize;
      if (!force && now === size) return;
      size = now;
      fitLines(block);
    };
    // A new text, or a font that has just loaded, is set again before the next frame is drawn.
    const refit = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        fit(true);
      });
    };
    fit(true);
    const resized = new ResizeObserver(() => fit(false));
    resized.observe(block);
    const changed = new MutationObserver(refit);
    changed.observe(block, {childList: true, characterData: true, subtree: true});
    const fonts = document.fonts;
    fonts?.addEventListener?.("loadingdone", refit);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      changed.disconnect();
      fonts?.removeEventListener?.("loadingdone", refit);
      unfitLines(block);
    };
  }, [ref]);
}

// The text shown beside a choice's number; empty for inline choices and for PDF choices that are only a number.
export function choiceText(question, index, pdf) {
  const choice = question.choices[index];
  if (question.inlineChoices || !choice) return "";
  return pdf && [NUMBERS[index], String(index + 1), `${index + 1}번`].includes(choice) ? "" : choice;
}

// How a question's choices are laid out: a row of numbers when they carry no text, else 5, 3 or 1 per row.
export function choiceLayout(question, pdf) {
  const texts = question.choices.map((_, index) => choiceText(question, index, pdf));
  return texts.some(Boolean) ? {marksOnly: false, columns: choiceColumns(texts)} : {marksOnly: true, columns: question.choices.length};
}

// What to tell the student about the choices. Picking one of the printed choices needs no words
// on screen (a paper shows none), so that legend is kept for screen readers only.
export function ChoiceLegend({question, marksOnly}) {
  const multiple = question.type === "multiple";
  const text = question.inlineChoices ? multiple ? "본문에 표시된 번호 중 해당하는 것을 모두 고르세요." : "본문에 표시된 번호 중 답을 고르세요."
    : multiple ? "해당하는 선택지를 모두 고르세요." : marksOnly ? "답 번호를 고르세요." : "답안 하나를 고르세요.";
  return <legend className={multiple || marksOnly ? undefined : "qb-visually-hidden"}>{text}</legend>;
}

// The choices under a question; inline choices are only numbers, since their text sits in the passage.
// `showAnswer` marks the correct choices, for the teacher's preview.
export function ChoiceList({question, showAnswer = false}) {
  if (!["single", "multiple"].includes(question.type)) return null;
  const correct = index => showAnswer && question.correct?.includes(index) ? "qb-exam-preview-correct" : undefined;
  const title = index => correct(index) && "정답";
  if (question.inlineChoices) return <p className="qb-exam-inline-choices-preview">{question.choices.map((_, index) => <span key={index} className={correct(index)} title={title(index) || undefined}>{NUMBERS[index] ?? index + 1}</span>)}</p>;
  return <ol className="qb-exam-preview-choices" data-columns={choiceColumns(question.choices)}>
    {question.choices.map((choice, index) => <li key={index} className={correct(index)}><span className="qb-exam-choice-mark" title={title(index) || undefined}>{NUMBERS[index] ?? index + 1}</span><ExamText>{choice}</ExamText></li>)}
  </ol>;
}

// A submitted answer or answer key: code stays verbatim, everything else renders math and inline code.
// The answer key: a short answer's accepted forms, or a single-choice question's accepted answers (중복 정답), read "또는".
export function keyText(question) {
  const correct = question.correct ?? [];
  if (question.type === "short") return correct.join(" 또는 ");
  if (question.type === "single" && correct.length > 1) return correct.map(index => answerText(question, [index])).join(" 또는 ") + " (중복 정답)";
  return answerText(question, correct);
}

export function KeyText({question}) {
  return <ExamText>{keyText(question)}</ExamText>;
}

export function AnswerText({question, answer}) {
  const text = answerText(question, answer);
  return question.type === "code" && text !== "미응답" ? <pre className="qb-exam-answer-code"><code>{text}</code></pre> : <ExamText>{text}</ExamText>;
}

// Counts a score up from zero once it appears; shows the final value at once when motion is reduced.
export function CountUp({value, duration = 900}) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(value) || reducedMotion()) {
      setShown(value);
      return;
    }
    let frame;
    const start = performance.now();
    const step = now => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setShown(progress === 1 ? value : Math.round(value * eased * 10) / 10);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return <><span aria-hidden="true">{shown}</span><span className="qb-visually-hidden">{value}</span></>;
}

// The line over a shared passage on a CSAT paper: "[1~3] 다음 글을 읽고 물음에 답하시오."
export function passageInstruction(questions, passageId) {
  if (!passageId) return null;
  const numbers = questions.flatMap((question, index) => question.passageId === passageId ? [questionNumber(question, index)] : []);
  if (!numbers.length) return null;
  // Runs of consecutive numbers read as ranges: 1, 2, 3, 5 → "1~3, 5".
  const runs = [];
  for (const number of numbers) {
    const run = runs.at(-1);
    if (run && /^\d+$/.test(number) && /^\d+$/.test(run.at(-1)) && Number(number) === Number(run.at(-1)) + 1) run.push(number);
    else runs.push([number]);
  }
  return `[${runs.map(run => run.length > 1 ? `${run[0]}~${run.at(-1)}` : run[0]).join(", ")}] 다음 글을 읽고 물음에 답하시오.`;
}

export function repeatedInlinePassageId(questions, question) {
  if (!question?.passage?.trim()) return null;
  const matches = questions.filter(item => item.passage === question.passage);
  return matches.length > 1 ? matches[0].id : null;
}

// A question as printed: shared passage, then the numbered question sentence with its score,
// then the question's own passage, figure and table, then `children` (the answer field on the
// exam screens). With `annotationKey` the surfaces take notes. The review uses the same layout
// to display saved notes. `split` sets a shared passage beside its question during the attempt.
export function QuestionBody({question, passage, inlinePassageId, annotationKey, reviewNotes, questionInk, number, instruction, split = false, children}) {
  const points = number != null && <>{" "}<span className="qb-exam-points">[{question.points}점]</span></>;
  const shared = passage && <ReadingPassage key={passage.id} title={passage.title || "공통 지문"} showTitle={Boolean(passage.title)} instruction={instruction}
    storageKey={annotationKey && `${annotationKey}:${passage.id}`}
    reviewedInk={reviewNotes && readReviewedInk(reviewNotes.storage, `${reviewNotes.attemptId}:${passage.id}`)}>
    <ExamText passage>{passage.content}</ExamText>
  </ReadingPassage>;
  // Inline passages repeated verbatim have their own sheet. Keep the old question-wide sheet too:
  // it also holds the stem, choices and scratch work, and existing ink can cross those boundaries.
  const inlineInk = reviewNotes && inlinePassageId && readReviewedInk(reviewNotes.storage, `${reviewNotes.attemptId}:inline:${inlinePassageId}`);
  const own = question.passage && <ReadingPassage key={question.id} title="지문" className="qb-reading-own" toolbar={!annotationKey}
    storageKey={annotationKey && inlinePassageId ? `${annotationKey}:inline:${inlinePassageId}` : undefined}
    reviewedInk={inlineInk} fixedSize={Boolean(questionInk || inlineInk)}>
    <ExamText passage>{question.passage}</ExamText>
  </ReadingPassage>;
  if (annotationKey) {
    const ink = <InkSurface key={question.id} storageKey={`${annotationKey}:sheet:${question.id}`} className="qb-exam-question-ink" label="문항" scratch>
      <QuestionContent question={question} number={number} points={points}>{own}</QuestionContent>
      {children}
    </InkSurface>;
    if (split && shared) return <div className="qb-exam-split">{shared}<div className="qb-exam-split-question">{ink}</div></div>;
    return <>
      {shared}
      {ink}
    </>;
  }
  return <>
    {shared}
    {questionInk ? <ReviewInkSurface ink={questionInk} className="qb-exam-question-ink" scratch>
      <QuestionContent question={question} number={number} points={points}>{own}</QuestionContent>
      {children}
    </ReviewInkSurface> : <>
      <QuestionContent question={question} number={number} points={points}>{own}</QuestionContent>
      {children}
    </>}
  </>;
}

// The question sentence, then `children` (its own passage), then its figure and table.
function QuestionContent({question, number, points, children}) {
  return <>
    {question.prompt?.trim() && <div className="qb-exam-stem">
      {number != null && <span className="qb-exam-stem-number">{number}.</span>}
      <ExamText trailing={points}>{question.prompt}</ExamText>
    </div>}
    {children}
    {question.imageUrl && <div className="qb-exam-figure"><img src={question.imageUrl} alt="문항 참고 자료" /></div>}
    {question.table?.length > 0 && <div className="qb-exam-table-wrap">
      <table aria-label="문항 참고 표"><tbody>{question.table.map((row, index) =>
        <tr key={index}>{row.map((cell, column) => <td key={column}><ExamText>{cell}</ExamText></td>)}</tr>
      )}</tbody></table>
    </div>}
  </>;
}

export function answerText(question, answer) {
  if (Array.isArray(answer)) {
    return answer.map(index => {
      const label = NUMBERS[index] ?? index + 1;
      const choice = question.choices?.[index];
      return choice && ![label, String(index + 1), `${index + 1}번`].includes(choice) ? `${label} ${choice}` : label;
    }).join(" · ") || "미응답";
  }
  return answer?.trim() || "미응답";
}

export function examPdfUrl(endpoint, type, attemptId) {
  const query = new URLSearchParams({type});
  if (attemptId) query.set("attemptId", attemptId);
  return `${endpoint}/pdf?${query}`;
}

export function questionNumber(question, index) {
  return question.number || String(index + 1);
}

export function PdfLinks({endpoint, teacher, attemptId, exam, results}) {
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const allTypes = [["question", "시험지 PDF"], ["answer", "정답지 PDF"], ["explanation", "해설지 PDF"]];
  const types = (teacher || results ? allTypes : allTypes.slice(0, 1)).filter(([type]) => exam?.format !== "pdf" || exam.documents?.[type]);

  async function download(type) {
    setPending(type);
    setError("");
    try {
      const response = await fetch(examPdfUrl(endpoint, type, attemptId), { signal: AbortSignal.timeout(40_000) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "PDF를 내려받지 못했습니다.");
      if (!response.headers.get("content-type")?.startsWith("application/pdf")) throw new Error("PDF 파일을 받지 못했습니다.");
      const disposition = response.headers.get("content-disposition") || "";
      const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const link = document.createElement("a");
      const url = URL.createObjectURL(await response.blob());
      link.href = url;
      link.download = encoded ? decodeURIComponent(encoded) : `exam-${type}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(failure.name === "TimeoutError" ? "PDF 생성 시간이 초과됐습니다. 다시 시도해 주세요." : failure.message || "PDF를 내려받지 못했습니다.");
    } finally {
      setPending("");
    }
  }

  return <div className="qb-exam-pdf-links">
    {types.map(([type, label]) => exam?.format === "pdf"
      ? <a className="qb-exam-button" key={type} href={examPdfUrl(endpoint, type, attemptId)} download>{label}<span aria-hidden="true">↓</span></a>
      : <button type="button" className="qb-exam-button" key={type} disabled={Boolean(pending)} onClick={() => download(type)}>{pending === type ? "PDF 만드는 중…" : label}<span aria-hidden="true">↓</span></button>)}
    {error && <span className="qb-exam-text-danger" role="alert">{error}</span>}
  </div>;
}
