"use client";

import {useDeferredValue, useEffect, useId, useMemo, useRef, useState} from "react";
import {X} from "lucide-react";
import {graphSvg, parseGraph} from "../lib/exam-graph.js";

export const NEW_GRAPH = "y = x^2 - 2x, 이름 y=f(x)\n점 A(1, -1)";

// Lines a teacher adds most, one click each: [button, line].
const SNIPPETS = [
  ["곡선", "y = x^2 - 1, 이름 y=f(x)"],
  ["범위 있는 곡선", "y = x + 1 (0 ≤ x ≤ 2), 끝점"],
  ["점", "점 A(1, 0)"],
  ["보조선 점", "점 P(2, 3), 보조선"],
  ["점근선", "x = 1, 점선"],
  ["직선", "직선 (0, 1) (2, 3), 이름 l"],
  ["선분", "선분 (0, 0) (2, 3)"],
  ["원", "원 (0, 0), 2"],
  ["색칠", "색칠 x^2, 0, 0 ≤ x ≤ 1"],
  ["글자", "글자 (1, 2) y=g(x)"],
  ["x 범위", "x: -3 ~ 3"],
  ["y 범위", "y: -2 ~ 4"],
  ["격자", "격자"],
  ["눈금", "눈금"],
];

const HELP = [
  ["y = 식", "곡선. 2x, x^2, \\frac{1}{x}, √x, |x|, sin x, log_2 x, e^x, π를 쓸 수 있어요."],
  ["y = 식 (0 ≤ x ≤ 2)", "x의 범위가 있는 곡선. 끝점을 붙이면 ≤는 ●, <는 ○로 끝을 찍어요."],
  [", 이름 y=f(x)", "곡선·직선 끝에 이름을 적어요. 점선을 붙이면 점선으로 그려요."],
  ["점 A(1, 2)", "점. 빈점은 ○, 보조선은 축까지 점선과 좌표, x값 a y값 f(a)로 축에 적을 글을 바꿔요. 위·아래·왼쪽·오른쪽으로 이름 자리를 정해요."],
  ["x = 1", "세로선(점근선은 , 점선)."],
  ["선분 A B · 직선 A B", "두 점을 잇는 선분, 두 점을 지나는 직선. 점 이름이나 (x, y)로 적어요."],
  ["원 (0, 0), 2", "중심과 반지름."],
  ["색칠 f, g, a ≤ x ≤ b", "두 식 사이를 칠해요(g를 빼면 x축까지)."],
  ["글자 (x, y) 글", "원하는 자리에 글을 적어요."],
  ["x: -2 ~ 4 · y: -1 ~ 5", "보이는 범위. 빼면 알맞게 정해요."],
  ["격자 · 눈금 · 너비 360", "모눈, 축의 눈금 숫자, 그림 너비(120~560)."],
];

// A dialog to write a graph's lines, with the graph drawn as they are typed.
export default function GraphDialog({source, editing, onSave, onClose}) {
  const dialog = useRef(null);
  const area = useRef(null);
  const titleId = useId();
  const [text, setText] = useState(source);
  const typed = useDeferredValue(text);
  const graph = useMemo(() => parseGraph(typed), [typed]);
  const svg = useMemo(() => graphSvg(graph), [graph]);

  useEffect(() => {
    const element = dialog.current;
    if (!element.open) element.showModal();
    area.current?.focus();
    area.current?.setSelectionRange(area.current.value.length, area.current.value.length);
  }, []);

  // A line from the list, put after the caret's line so the browser's undo still covers it.
  function addLine(line) {
    const textarea = area.current;
    const value = textarea.value;
    const lineEnd = value.indexOf("\n", textarea.selectionEnd);
    const at = lineEnd < 0 ? value.length : lineEnd;
    const insert = (value.slice(0, at).trim() ? "\n" : "") + line;
    textarea.focus();
    textarea.setSelectionRange(at, at);
    if (!document.execCommand?.("insertText", false, insert)) setText(value.slice(0, at) + insert + value.slice(at));
    requestAnimationFrame(() => textarea.setSelectionRange(at + insert.length, at + insert.length));
  }

  function save() {
    const body = text.split("\n").map(line => line.trimEnd()).join("\n").trim();
    if (!body) return;
    dialog.current.close();
    onSave(body);
  }

  return <dialog ref={dialog} className="qb-graph-dialog" aria-labelledby={titleId} onClose={onClose}>
    <header>
      <h2 id={titleId}>{editing ? "그래프 고치기" : "그래프 넣기"}</h2>
      <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label="닫기" onClick={() => dialog.current.close()}><X size={16} aria-hidden="true" /></button>
    </header>
    <div className="qb-graph-body">
      <div className="qb-graph-source">
        <label htmlFor={`${titleId}-lines`}>그래프에 넣을 것 <small>한 줄에 하나씩</small></label>
        <textarea ref={area} id={`${titleId}-lines`} value={text} rows={9} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          aria-describedby={`${titleId}-errors`} onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save(); } }} />
        <div className="qb-graph-snippets" role="group" aria-label="줄 넣기">
          {SNIPPETS.map(([label, line]) => <button key={label} type="button" title={line} onPointerDown={event => event.preventDefault()} onClick={() => addLine(line)}>+ {label}</button>)}
        </div>
        <details className="qb-graph-help">
          <summary>쓰는 법</summary>
          <dl>{HELP.map(([term, description]) => <div key={term}><dt><code>{term}</code></dt><dd>{description}</dd></div>)}</dl>
        </details>
      </div>
      <figure className="qb-graph-preview">
        <figcaption>미리보기</figcaption>
        <div className="qb-exam-graph" dangerouslySetInnerHTML={{__html: svg}} />
        <div id={`${titleId}-errors`} aria-live="polite">
          {graph.errors.length > 0 && <ul className="qb-graph-errors">
            {graph.errors.map(error => <li key={error.line}><b>{error.line}번째 줄</b> {error.message} <code>{error.text}</code></li>)}
          </ul>}
        </div>
      </figure>
    </div>
    <footer>
      {graph.errors.length > 0 && <small>읽지 못한 줄은 빼고 그려요.</small>}
      <button type="button" className="qb-exam-button" onClick={() => dialog.current.close()}>취소</button>
      <button type="button" className="qb-exam-button qb-exam-primary" disabled={!text.trim()} onClick={save}>{editing ? "고치기" : "넣기"}</button>
    </footer>
  </dialog>;
}
