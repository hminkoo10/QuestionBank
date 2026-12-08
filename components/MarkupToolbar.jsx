"use client";

import {useEffect, useRef, useState} from "react";
import katex from "katex";
import {Bold, ChartSpline, CircleHelp, Code, Radical, Sigma, SquareDashed, Underline, X} from "lucide-react";
import GraphDialog, {NEW_GRAPH} from "./GraphDialog.jsx";
import {graphBlockAt} from "../lib/exam-graph.js";
import {CODE_LANGUAGES} from "../lib/code-highlight.js";
import {CHOICE_MARKS, countChoiceMarks, parseExamMarkup} from "../lib/exam-markup.js";
import {MATH_SYMBOLS, MATH_TEMPLATES, formulaEdit, paletteEdit} from "../lib/math-palette.js";
import {typedMath} from "../lib/exam-math.js";

// One formatting bar for a whole form. It writes into the text field last focused inside `scope`
// that carries data-markup: "block" fields (a question, a passage, an explanation) take every tool,
// "inline" ones (a choice, a table cell) only the tools that stay on one line. data-marks lets the
// field take ① 선지, data-markup-label names it on the bar so the teacher sees where text goes.

// A field's value set as if typed, for browsers without execCommand("insertText"); React hears the input event.
function setValue(field, value) {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
  field.dispatchEvent(new Event("input", {bubbles: true}));
}

// Replaces the field's selection through insertText, so the browser's undo still works.
// `edit(selected, before, after)` returns the text to insert and the range to select in it.
export function editField(field, edit) {
  const {selectionStart: start, selectionEnd: end, value: text} = field;
  const selected = text.slice(start, end);
  const {insert, select} = edit(selected, text.slice(0, start), text.slice(end));
  field.focus();
  field.setSelectionRange(start, end);
  if (insert !== selected && !document.execCommand?.("insertText", false, insert)) setValue(field, text.slice(0, start) + insert + text.slice(end));
  selectAfter(field, start + select[0], start + select[1]);
}

// Selects right away, so typing goes to the right place, and once more after React has
// re-rendered, unless the teacher has typed since.
function selectAfter(field, from, to) {
  field.setSelectionRange(from, to);
  const value = field.value;
  requestAnimationFrame(() => {
    if (field.value === value && (field.selectionStart !== from || field.selectionEnd !== to)) field.setSelectionRange(from, to);
  });
}

function nextRegionLabel(text) {
  const used = new Set(parseExamMarkup(text).filter(token => token.type === "region").map(token => token.label.toUpperCase()));
  // Keep existing labels intact and use A–Z, then AA, AB, … if the passage needs more.
  for (let number = 0; ; number++) {
    let label = "";
    for (let index = number; index >= 0; index = Math.floor(index / 26) - 1) {
      label = String.fromCharCode(65 + index % 26) + label;
    }
    if (!used.has(label)) return label;
  }
}

// Spaces at the edges of a selection stay outside the markers, which need text right inside them.
const wrapEdit = (marker, fallback, close = marker) => selected => {
  const lead = selected.match(/^\s*/)[0];
  const trail = selected.slice(lead.length).match(/\s*$/)[0];
  const inner = selected.trim() || fallback;
  const from = lead.length + marker.length;
  const after = from + inner.length + close.length;
  // Wrapped text keeps the caret after it; the placeholder word is selected so typing replaces it.
  return {insert: lead + marker + inner + close + trail, select: selected.trim() ? [after, after] : [from, from + inner.length]};
};

const choiceEdit = (selected, before) => {
  const mark = CHOICE_MARKS[Math.min(countChoiceMarks(before), CHOICE_MARKS.length - 1)];
  if (!selected.trim()) return {insert: mark, select: [mark.length, mark.length]};
  const lead = selected.match(/^\s*/)[0];
  const insert = `${lead}${mark}__${selected.trim()}__${selected.slice(lead.length).match(/\s*$/)[0]}`;
  return {insert, select: [insert.length, insert.length]};
};

// A fenced block around the selection, on lines of its own: ```보기, ```박스, ```[A], ```python …
const fenceEdit = (info, placeholder) => (selected, before, after) => {
  const name = typeof info === "function" ? info(before + selected + after) : info;
  const open = (before && !before.endsWith("\n") ? "\n" : "") + "```" + name + "\n";
  const inner = selected.replace(/\n$/, "") || placeholder;
  const lineBreak = (after ? !after.startsWith("\n") : selected.endsWith("\n")) ? "\n" : "";
  return {insert: `${open}${inner}\n\`\`\`${lineBreak}`, select: [open.length, open.length + inner.length]};
};

const region = side => fenceEdit(text => `[${nextRegionLabel(text)}]${side}`, "표시할 부분");
const FORMATS = {
  박스: fenceEdit("박스", "상자에 넣을 글"),
  자료: fenceEdit("박스 자료", "자료 내용"),
  "구간-왼쪽": region(" 왼쪽"),
  구간: region(""),
  네모: wrapEdit("[[", "글자", "]]"),
  빈칸: () => ({insert: "[[    ]]", select: [8, 8]}),
  드러냄: wrapEdit("^^", "글자"),
  가운데: fenceEdit("가운데", "가운데에 놓을 줄"),
  오른쪽: fenceEdit("오른쪽", "- 지은이, 「작품」 -"),
};
// A code editor box for one language (```python), or a terminal box for a program's output or input.
const codeEdit = language => fenceEdit(language, {출력: "실행 결과", 입력: "입력 내용"}[language] ?? "코드");

// How each template looks on its button, set once.
let templateHtml = null;
function templatePreviews() {
  templateHtml ??= MATH_TEMPLATES.map(template => katex.renderToString("\\displaystyle " + typedMath(template.tex.replace(/[‹›]/g, "")), {throwOnError: false, strict: "ignore"}));
  return templateHtml;
}

const HELP = [
  ["$x^2+1$", "수식 (문장 안)"],
  ["$$\\int_0^1 x\\,dx$$", "수식 (한 줄 가운데)"],
  ["__글자__", "밑줄"],
  ["**글자**", "굵게"],
  ["[[글자]]", "네모 칸"],
  ["^^글자^^", "드러냄표"],
  ["①__글자__", "지문 속 선지"],
  ["```보기\n…\n```", "<보기> 상자"],
  ["```python\n…\n```", "코드 상자"],
];

function MathPalette({onInsert, onClose}) {
  const [tab, setTab] = useState(0);
  const tabs = ["수식 틀", ...MATH_SYMBOLS.map(group => group.label)];
  const keep = event => event.preventDefault();
  return <div className="qb-markup-panel qb-math-palette" role="group" aria-label="수식·기호 넣기">
    <div className="qb-markup-panel-head">
      <div className="qb-math-tabs" role="tablist" aria-label="수식·기호 종류">
        {tabs.map((label, index) => <button type="button" role="tab" key={label} aria-selected={tab === index} onPointerDown={keep} onClick={() => setTab(index)}>{label}</button>)}
      </div>
      <button type="button" className="qb-markup-panel-close" aria-label="수식·기호 닫기" onPointerDown={keep} onClick={onClose}><X size={15} aria-hidden="true" /></button>
    </div>
    {tab === 0 ? <div className="qb-math-templates" role="tabpanel">
      {MATH_TEMPLATES.map((template, index) => <button type="button" key={template.label} title={`${template.label} · ${template.tex.replace(/[‹›]/g, "")}`} onPointerDown={keep} onClick={() => onInsert(template)}>
        <span className="qb-math-template-face" aria-hidden="true" dangerouslySetInnerHTML={{__html: templatePreviews()[index]}} />
        <span>{template.label}</span>
      </button>)}
    </div> : <div className="qb-math-symbols" role="tabpanel">
      {MATH_SYMBOLS[tab - 1].symbols.map(([char, name]) => <button type="button" key={char} title={name} aria-label={name} onPointerDown={keep} onClick={() => onInsert({char})}>{char}</button>)}
    </div>}
    <p className="qb-markup-panel-note">커서가 수식($…$) 안에 있으면 그 자리에 넣고, 밖이면 $…$로 감싸 넣어요. 글을 골라 두고 수식 틀을 누르면 고른 글이 틀 안으로 들어가요.</p>
  </div>;
}

function MarkupHelp({onClose}) {
  return <div className="qb-markup-panel qb-markup-help" role="group" aria-label="서식 쓰는 법">
    <div className="qb-markup-panel-head">
      <strong>서식 쓰는 법</strong>
      <button type="button" className="qb-markup-panel-close" aria-label="서식 쓰는 법 닫기" onClick={onClose}><X size={15} aria-hidden="true" /></button>
    </div>
    <dl>{HELP.map(([code, meaning]) => <div key={meaning}><dt><code>{code}</code></dt><dd>{meaning}</dd></div>)}</dl>
    <p className="qb-markup-panel-note">버튼을 누르면 이 표시가 알아서 들어가요. 글을 먼저 고르고 누르면 고른 글에 씌워져요. 단축키: 굵게 Ctrl+B, 밑줄 Ctrl+U.</p>
  </div>;
}

export default function MarkupToolbar({scope}) {
  const [target, setTarget] = useState(null);
  const [panel, setPanel] = useState(null);
  const [graph, setGraph] = useState(null);
  const bar = useRef(null);

  // The field text goes into: the last one focused, else the first in the form.
  const field = () => target?.isConnected && scope.current?.contains(target) ? target : scope.current?.querySelector("[data-markup]") ?? null;

  useEffect(() => {
    const root = scope.current;
    if (!root) return;
    setTarget(current => current?.isConnected ? current : root.querySelector("[data-markup]"));
    const pick = event => {
      if (event.target.matches?.("[data-markup]")) setTarget(event.target);
    };
    // Ctrl/⌘+B and +U in any field of the form.
    const keys = event => {
      if (!event.target.matches?.("[data-markup]") || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (key !== "b" && key !== "u") return;
      event.preventDefault();
      editField(event.target, key === "b" ? wrapEdit("**", "굵게") : wrapEdit("__", "밑줄"));
    };
    root.addEventListener("focusin", pick);
    root.addEventListener("keydown", keys);
    return () => {
      root.removeEventListener("focusin", pick);
      root.removeEventListener("keydown", keys);
    };
  }, [scope]);

  // The field text goes into is outlined while the bar is used.
  useEffect(() => {
    if (!target) return;
    target.dataset.markupTarget = "";
    return () => { delete target.dataset.markupTarget; };
  }, [target]);

  // Escape or a click outside closes the palette or the help.
  useEffect(() => {
    if (!panel) return;
    const close = event => {
      if (event.type === "keydown" ? event.key === "Escape" && !document.querySelector("dialog[open]") : !bar.current?.contains(event.target) && !event.target.matches?.("[data-markup]")) setPanel(null);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [panel]);

  const current = target?.isConnected ? target : null;
  const block = !current || current.dataset.markup === "block";
  const marks = current?.dataset.marks === "true";
  const apply = edit => {
    const element = field();
    if (element) editField(element, edit);
  };
  const blockApply = edit => {
    const element = field();
    if (element?.dataset.markup === "block") editField(element, edit);
  };

  // A graph: written in a dialog, kept in the text as a ```그래프 fence. With the caret in one, it is edited.
  function openGraph() {
    const textarea = field();
    if (textarea?.dataset.markup !== "block") return;
    const found = graphBlockAt(textarea.value, textarea.selectionStart);
    const caret = textarea.selectionEnd;
    setGraph(found ? {...found, editing: true, textarea} : {start: caret, end: caret, source: NEW_GRAPH, editing: false, textarea});
  }
  function saveGraph(body) {
    if (!graph?.textarea.isConnected) return;
    const {start, end, editing, textarea} = graph;
    const text = textarea.value;
    let insert = "```그래프\n" + body + "\n```";
    if (!editing) insert = (start && text[start - 1] !== "\n" ? "\n" : "") + insert + (end < text.length && text[end] !== "\n" ? "\n" : "");
    textarea.focus();
    textarea.setSelectionRange(start, end);
    if (!document.execCommand?.("insertText", false, insert)) setValue(textarea, text.slice(0, start) + insert + text.slice(end));
    selectAfter(textarea, start + insert.length, start + insert.length);
  }

  const keep = event => event.preventDefault();
  const toggle = name => setPanel(open => open === name ? null : name);
  return <div className="qb-markup-bar" ref={bar}>
    {graph && <GraphDialog source={graph.source} editing={graph.editing} onSave={saveGraph} onClose={() => setGraph(null)} />}
    <div className="qb-markup-tools" role="toolbar" aria-label="서식">
      <button type="button" onPointerDown={keep} onClick={() => apply(wrapEdit("__", "밑줄"))} className="qb-markup-plain" title="밑줄 (Ctrl+U) · __글자__"><Underline size={14} aria-hidden="true" /><span>밑줄</span></button>
      <button type="button" onPointerDown={keep} onClick={() => apply(wrapEdit("**", "굵게"))} className="qb-markup-plain" title="굵게 (Ctrl+B) · **글자**"><Bold size={14} aria-hidden="true" /><span>굵게</span></button>
      <span className="qb-markup-divider" aria-hidden="true" />
      <button type="button" onPointerDown={keep} onClick={() => apply(formulaEdit)} title="수식 칸 $…$ · 고른 글을 수식으로"><Radical size={14} aria-hidden="true" /><span>수식</span></button>
      <button type="button" onPointerDown={keep} onClick={() => toggle("math")} aria-expanded={panel === "math"} className="qb-markup-emphasis" title="분수·근호·시그마 같은 수식 틀과 그리스 문자·기호"><Sigma size={14} aria-hidden="true" /><span>수식·기호</span></button>
      <span className="qb-markup-divider" aria-hidden="true" />
      {marks && <button type="button" onPointerDown={keep} onClick={() => blockApply(choiceEdit)} title="선택한 부분 앞에 다음 번호를 붙이고 밑줄을 긋습니다">① 선지</button>}
      <button type="button" onPointerDown={keep} disabled={!block} onClick={() => blockApply(fenceEdit("보기", "보기 내용"))} title="<보기> 상자">&lt;보기&gt;</button>
      <button type="button" onPointerDown={keep} disabled={!block} onClick={openGraph} title="그래프 넣기 · 커서를 그래프(```그래프) 안에 두고 누르면 고치기"><ChartSpline size={14} aria-hidden="true" /><span>그래프</span></button>
      <label className="qb-markup-code" data-disabled={!block || undefined} title="글상자, 왼쪽·오른쪽 [A] 구간 표시, 네모 칸, 드러냄표, 글 정렬을 넣습니다">
        <SquareDashed size={14} aria-hidden="true" />
        <select value="" disabled={!block} aria-label="지문 서식 넣기" onChange={event => FORMATS[event.target.value] && blockApply(FORMATS[event.target.value])}>
          <option value="">지문 서식</option>
          <optgroup label="상자">
            <option value="박스">글상자 (```박스)</option>
            <option value="자료">제목 있는 상자 &lt;자료&gt;</option>
          </optgroup>
          <optgroup label="표시">
            <option value="구간-왼쪽">왼쪽 [A] 구간 표시</option>
            <option value="구간">오른쪽 [A] 구간 표시</option>
            <option value="네모">네모 칸 글자 [[글자]]</option>
            <option value="빈칸">빈 네모 칸 [[    ]]</option>
            <option value="드러냄">드러냄표 ^^글자^^</option>
          </optgroup>
          <optgroup label="정렬">
            <option value="가운데">가운데 정렬 (제목)</option>
            <option value="오른쪽">오른쪽 정렬 (출처)</option>
          </optgroup>
        </select>
      </label>
      <label className="qb-markup-code" data-disabled={!block || undefined} title="코드 상자 · ```python 처럼 언어를 붙이면 편집기 모양, ```출력은 터미널 모양">
        <Code size={14} aria-hidden="true" />
        <select value="" disabled={!block} aria-label="코드 상자 넣기" onChange={event => event.target.value && blockApply(codeEdit(event.target.value))}>
          <option value="">코드</option>
          <optgroup label="코드 편집기">
            {CODE_LANGUAGES.map(language => <option key={language.id} value={language.id}>{language.name}</option>)}
          </optgroup>
          <optgroup label="터미널">
            <option value="출력">출력 (실행 결과)</option>
            <option value="입력">입력</option>
          </optgroup>
        </select>
      </label>
      <span className="qb-markup-where" aria-live="polite">{current?.dataset.markupLabel && <>입력 칸: <strong>{current.dataset.markupLabel}</strong></>}</span>
      <button type="button" onClick={() => toggle("help")} aria-expanded={panel === "help"} title="서식 쓰는 법"><CircleHelp size={14} aria-hidden="true" /><span className="qb-visually-hidden">서식 쓰는 법</span></button>
    </div>
    {panel === "math" && <MathPalette onClose={() => setPanel(null)} onInsert={item => apply((selected, before, after) => paletteEdit(item, selected, before, after))} />}
    {panel === "help" && <MarkupHelp onClose={() => setPanel(null)} />}
  </div>;
}
