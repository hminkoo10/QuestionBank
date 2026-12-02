"use client";

import {useEffect, useState} from "react";
import katex from "katex";
import ReadingPassage from "./ReadingPassage.jsx";
import {CHOICE_MARKS, parseExamMarkup, plainExamText} from "../lib/exam-markup.js";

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

function MathText({value, displayMode}) {
  try {
    return <span dangerouslySetInnerHTML={{__html: katex.renderToString(value, {displayMode, throwOnError: true, trust: false})}} />;
  } catch {
    return <span>{value}</span>;
  }
}

function markupNodes(tokens) {
  return tokens.map((token, index) => {
    switch (token.type) {
      case "pre": return <pre key={index}><code>{token.value}</code></pre>;
      case "box": return <div className="qb-exam-box" key={index}><span className="qb-exam-box-label">&lt;{token.label}&gt;</span><div>{markupNodes(token.children)}</div></div>;
      case "math": return <MathText key={index} value={token.value} displayMode={token.display} />;
      case "code": return <code key={index}>{token.value}</code>;
      case "underline": return <u key={index}>{markupNodes(token.children)}</u>;
      case "bold": return <strong key={index}>{markupNodes(token.children)}</strong>;
      default: return <span key={index}>{token.value}</span>;
    }
  });
}

export function ExamText({children}) {
  return <div className="qb-exam-text">{markupNodes(parseExamMarkup(children))}</div>;
}

// The choices under a question; inline choices are only numbers, since their text sits in the passage.
export function ChoiceList({question}) {
  if (!["single", "multiple"].includes(question.type)) return null;
  if (question.inlineChoices) return <p className="qb-exam-inline-choices-preview">{question.choices.map((_, index) => <span key={index}>{NUMBERS[index] ?? index + 1}</span>)}</p>;
  return <ol className="qb-exam-preview-choices">
    {question.choices.map((choice, index) => <li key={index}><span>{NUMBERS[index] ?? index + 1}</span><ExamText>{choice}</ExamText></li>)}
  </ol>;
}

// A submitted answer or answer key: code stays verbatim, everything else renders math and inline code.
export function AnswerText({question, answer}) {
  const text = answerText(question, answer);
  return question.type === "code" && text !== "미응답" ? <pre className="qb-exam-answer-code"><code>{text}</code></pre> : <ExamText>{text}</ExamText>;
}

// Counts a score up from zero once it appears; shows the final value at once when motion is reduced.
export function CountUp({value, duration = 900}) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(value) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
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

export function QuestionBody({question, passage, annotationKey}) {
  return <>
    {passage && <ReadingPassage key={passage.id} title={passage.title || "공통 지문"} storageKey={annotationKey && `${annotationKey}:${passage.id}`}>
      <ExamText>{passage.content}</ExamText>
    </ReadingPassage>}
    <ExamText>{question.prompt}</ExamText>
    {question.passage && <ReadingPassage key={question.id} title="지문" storageKey={annotationKey && `${annotationKey}:question:${question.id}`}>
      <ExamText>{question.passage}</ExamText>
    </ReadingPassage>}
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
