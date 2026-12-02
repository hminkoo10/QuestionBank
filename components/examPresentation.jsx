"use client";

import {useState} from "react";
import katex from "katex";

export const SUBJECTS = ["국어", "영어", "수학", "사회", "과학", "프로그래밍"];
export const TYPES = {
  single: "객관식",
  multiple: "복수 선택",
  short: "단답형",
  essay: "서술형",
  code: "코드 작성",
};
export const RELEASES = {immediate: "제출 직후", deadline: "시험 종료 후", manual: "교사가 공개할 때"};
export const NUMBERS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫"];
export const method = (method, body) => ({method, body});
const dateFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

export function dateText(value) {
  return value ? dateFormat.format(new Date(value)) : "설정 없음";
}

function MathText({value, displayMode}) {
  try {
    return <span dangerouslySetInnerHTML={{__html: katex.renderToString(value, {displayMode, throwOnError: true, trust: false})}} />;
  } catch {
    return <span>{value}</span>;
  }
}

export function ExamText({children}) {
  const sections = String(children ?? "").split(/(```[^\n]*\n[\s\S]*?```|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return <div className="qb-exam-text">{sections.map((part, index) => {
    if (part.startsWith("```") && part.endsWith("```") && part.includes("\n")) {
      return <pre key={index}><code>{part.slice(part.indexOf("\n") + 1, -3)}</code></pre>;
    }
    if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
      return <MathText key={index} value={part.slice(2, -2)} displayMode />;
    }
    if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
      return <MathText key={index} value={part.slice(1, -1)} />;
    }
    return <span key={index}>{part}</span>;
  })}</div>;
}

export function QuestionBody({question, passage}) {
  return <>
    {passage && <aside className="qb-exam-passage">
      <h4>{passage.title || "공통 지문"}</h4>
      <ExamText>{passage.content}</ExamText>
    </aside>}
    <ExamText>{question.prompt}</ExamText>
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
    return answer.map(index => `${NUMBERS[index] ?? index + 1} ${question.choices?.[index] ?? ""}`).join(" · ") || "미응답";
  }
  return answer?.trim() || "미응답";
}

export function PdfLinks({endpoint, teacher, attemptId}) {
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const suffix = attemptId ? `&attemptId=${encodeURIComponent(attemptId)}` : "";
  const types = teacher ? [["question", "시험지 PDF"], ["answer", "정답지 PDF"], ["explanation", "해설지 PDF"]] : [["question", "시험지 PDF"]];

  async function download(type) {
    setPending(type);
    setError("");
    try {
      const response = await fetch(`${endpoint}/pdf?type=${type}${suffix}`);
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
      setError(failure.message || "PDF를 내려받지 못했습니다.");
    } finally {
      setPending("");
    }
  }

  return <div className="qb-exam-pdf-links">
    {types.map(([type, label]) => <button type="button" className="qb-exam-button" key={type} disabled={Boolean(pending)} onClick={() => download(type)}>{pending === type ? "준비 중…" : label}<span aria-hidden="true">↓</span></button>)}
    {error && <span className="qb-exam-text-danger" role="alert">{error}</span>}
  </div>;
}
