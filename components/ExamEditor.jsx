"use client";

import {cloneElement, useEffect, useEffectEvent, useId, useRef, useState} from "react";
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bold, ChartSpline, Code, Copy, Eye, Plus, RotateCcw, SquareDashed, Trash2, Underline, X} from "lucide-react";
import {useUnsavedWarning} from "./workspaceNavigation.js";
import {ChoiceList, NUMBERS, QuestionBody, RELEASES, SUBJECTS, TYPES, method, plainPreview} from "./examPresentation";
import {countChoiceMarks, parseExamMarkup} from "../lib/exam-markup.js";
import {CODE_LANGUAGES} from "../lib/code-highlight.js";
import {ExamDocuments, ExamMarkingMap, nextPdfNumber} from "./ExamDocumentEditor";
import {EssayPartialCreditSwitch, EssayRubricField} from "./EssayGradingFields.jsx";
import {newPdfQuestion} from "./pdfAnswerKey";
import DecimalInput from "./DecimalInput.jsx";
import GraphDialog, {NEW_GRAPH} from "./GraphDialog.jsx";
import {graphBlockAt} from "../lib/exam-graph.js";
import {PRACTICE_ATTEMPT_LIMIT, isPractice} from "../lib/exam-modes.js";
import {dateInputLimits, inDateRange} from "../lib/date-input.js";

const emptySettings = {mode: "exam", durationMinutes: 50, opensAt: null, closesAt: null, maxAttempts: 1, shuffleQuestions: false, shuffleChoices: false, release: "manual", aiGrading: false, oneByOne: true};
const MODES = [
  ["exam", "시험", "정해진 횟수와 기간 안에 응시하고, 정답은 설정한 시점에 공개합니다."],
  ["practice", "모의시험", "학생이 횟수 제한 없이 언제든 풀고, 제출하면 바로 점수·정답·해설을 봅니다."],
];
const defaultExam = {title: "", subject: "국어", subjectLabel: "", format: "authored", description: "", settings: emptySettings, passages: [], questions: []};
const maxPdfBytes = 16 * 1024 * 1024;
const newQuestion = () => ({
  id: crypto.randomUUID(), type: "single", prompt: "", choices: ["", "", "", "", ""],
  correct: [], points: 1, explanation: "", passageId: null, imageUrl: "", table: [], language: "javascript", testCases: [],
});
const draftDate = date => date ? new Date(new Date(date).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16) : "";
const dateValue = input => input ? new Date(`${input}+09:00`).toISOString() : null;
const needsRubric = question => question.type === "essay" && question.partialCredit === true && !question.rubric?.trim();

function Field({label, details, children, className = ""}) {
  const id = useId();
  const hintId = details ? `${id}-hint` : undefined;
  return <div className={`qb-exam-field ${className}`}>
    <label htmlFor={id}>{label}</label>
    {cloneElement(children, {id, "aria-describedby": hintId})}
    {details && <small id={hintId}>{details}</small>}
  </div>;
}

function IconButton({label, icon: Icon, ...props}) {
  return <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label={label} title={label} {...props}><Icon size={15} aria-hidden="true" /></button>;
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

// A textarea with buttons for the exam text markup. Edits go through insertText so the browser's undo still works.
function MarkupArea({value, onChange, marks = false, ...props}) {
  const area = useRef(null);
  function apply(edit) {
    const textarea = area.current;
    if (!textarea) return;
    const {selectionStart: start, selectionEnd: end} = textarea;
    const text = textarea.value;
    const {insert, select} = edit(text.slice(start, end), text.slice(0, start), text.slice(end));
    textarea.focus();
    textarea.setSelectionRange(start, end);
    if (!document.execCommand?.("insertText", false, insert)) onChange(text.slice(0, start) + insert + text.slice(end));
    requestAnimationFrame(() => textarea.setSelectionRange(start + select[0], start + select[1]));
  }
  // Spaces at the edges of a selection stay outside the markers, which need text right inside them.
  const wrap = (marker, fallback, close = marker) => apply(selected => {
    const lead = selected.match(/^\s*/)[0];
    const trail = selected.slice(lead.length).match(/\s*$/)[0];
    const inner = selected.trim() || fallback;
    const from = lead.length + marker.length;
    const after = from + inner.length + close.length;
    // Wrapped text keeps the caret after it; the placeholder word is selected so typing replaces it.
    return {insert: lead + marker + inner + close + trail, select: selected.trim() ? [after, after] : [from, from + inner.length]};
  });
  const choice = () => apply((selected, before) => {
    const mark = NUMBERS[Math.min(countChoiceMarks(before), NUMBERS.length - 1)];
    if (!selected.trim()) return {insert: mark, select: [mark.length, mark.length]};
    const lead = selected.match(/^\s*/)[0];
    const insert = `${lead}${mark}__${selected.trim()}__${selected.slice(lead.length).match(/\s*$/)[0]}`;
    return {insert, select: [insert.length, insert.length]};
  });
  // A fenced block around the selection, on lines of its own: ```보기, ```박스, ```[A], ```python …
  const fence = (info, placeholder) => apply((selected, before, after) => {
    const name = typeof info === "function" ? info(before + selected + after) : info;
    const open = (before && !before.endsWith("\n") ? "\n" : "") + "```" + name + "\n";
    const inner = selected.replace(/\n$/, "") || placeholder;
    const lineBreak = (after ? !after.startsWith("\n") : selected.endsWith("\n")) ? "\n" : "";
    return {insert: `${open}${inner}\n\`\`\`${lineBreak}`, select: [open.length, open.length + inner.length]};
  });
  const box = () => fence("보기", "보기 내용");
  // A code editor box for one language (```python), or a terminal box for a program's output or input.
  const code = language => fence(language, {출력: "실행 결과", 입력: "입력 내용"}[language] ?? "코드");
  const region = (side = "") => fence(text => `[${nextRegionLabel(text)}]${side}`, "표시할 부분");
  const formats = {
    박스: () => fence("박스", "상자에 넣을 글"),
    자료: () => fence("박스 자료", "자료 내용"),
    "구간-왼쪽": () => region(" 왼쪽"),
    구간: () => region(),
    네모: () => wrap("[[", "글자", "]]"),
    빈칸: () => apply(() => ({insert: "[[    ]]", select: [8, 8]})),
    드러냄: () => wrap("^^", "글자"),
    가운데: () => fence("가운데", "가운데에 놓을 줄"),
    오른쪽: () => fence("오른쪽", "- 지은이, 「작품」 -"),
  };
  // A graph: written in a dialog, kept in the text as a ```그래프 fence. With the caret in one, it is edited.
  const [graph, setGraph] = useState(null);
  function openGraph() {
    const textarea = area.current;
    if (!textarea) return;
    const block = graphBlockAt(textarea.value, textarea.selectionStart);
    const caret = textarea.selectionEnd;
    setGraph(block ? {...block, editing: true} : {start: caret, end: caret, source: NEW_GRAPH, editing: false});
  }
  function saveGraph(body) {
    const textarea = area.current;
    if (!textarea || !graph) return;
    const {start, end, editing} = graph;
    const text = textarea.value;
    let insert = "```그래프\n" + body + "\n```";
    if (!editing) insert = (start && text[start - 1] !== "\n" ? "\n" : "") + insert + (end < text.length && text[end] !== "\n" ? "\n" : "");
    textarea.focus();
    textarea.setSelectionRange(start, end);
    if (!document.execCommand?.("insertText", false, insert)) onChange(text.slice(0, start) + insert + text.slice(end));
    requestAnimationFrame(() => textarea.setSelectionRange(start + insert.length, start + insert.length));
  }
  const keep = event => event.preventDefault();
  return <div className="qb-markup-area">
    {graph && <GraphDialog source={graph.source} editing={graph.editing} onSave={saveGraph} onClose={() => setGraph(null)} />}
    <div className="qb-markup-tools" role="toolbar" aria-label="서식">
      <button type="button" onPointerDown={keep} onClick={() => wrap("__", "밑줄")} title="밑줄 (Ctrl+U) · __글자__"><Underline size={14} aria-hidden="true" /><span>밑줄</span></button>
      <button type="button" onPointerDown={keep} onClick={() => wrap("**", "굵게")} title="굵게 (Ctrl+B) · **글자**"><Bold size={14} aria-hidden="true" /><span>굵게</span></button>
      {marks && <button type="button" onPointerDown={keep} onClick={choice} title="선택한 부분 앞에 다음 번호를 붙이고 밑줄을 긋습니다">① 선지</button>}
      <button type="button" onPointerDown={keep} onClick={box} title="<보기> 상자">&lt;보기&gt;</button>
      <button type="button" onPointerDown={keep} onClick={openGraph} title="그래프 넣기 · 커서를 그래프(```그래프) 안에 두고 누르면 고치기"><ChartSpline size={14} aria-hidden="true" /><span>그래프</span></button>
      <label className="qb-markup-code" title="글상자, 왼쪽·오른쪽 [A] 구간 표시, 네모 칸, 드러냄표, 글 정렬을 넣습니다">
        <SquareDashed size={14} aria-hidden="true" />
        <select value="" aria-label="지문 서식 넣기" onChange={event => formats[event.target.value]?.()}>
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
      <label className="qb-markup-code" title="코드 상자 · ```python 처럼 언어를 붙이면 편집기 모양, ```출력은 터미널 모양">
        <Code size={14} aria-hidden="true" />
        <select value="" aria-label="코드 상자 넣기" onChange={event => event.target.value && code(event.target.value)}>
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
    </div>
    <textarea ref={area} value={value} onChange={event => onChange(event.target.value)} onKeyDown={event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "u") { event.preventDefault(); wrap("__", "밑줄"); }
      if (key === "b") { event.preventDefault(); wrap("**", "굵게"); }
    }} {...props} />
  </div>;
}

function reorder(items, index, direction) {
  const updated = [...items];
  [updated[index], updated[index + direction]] = [updated[index + direction], updated[index]];
  return updated;
}

function Settings({settings, change, pdf, pdfOnly}) {
  // A year outside 2000~2099 (a six-digit one while typing) is not taken; the field keeps the last good time.
  const changeDate = (key, input) => {
    if (!input) change(key, null);
    else if (inDateRange(input)) change(key, dateValue(input));
  };
  if (pdfOnly) return <div className="qb-exam-form-grid">
    <Field label="PDF 공개 시작 (KST, 선택)" details="비워 두면 게시하자마자 학생이 볼 수 있어요.">
      <input type="datetime-local" {...dateInputLimits} value={draftDate(settings.opensAt)} onChange={e => changeDate("opensAt", e.target.value)} />
    </Field>
    <Field label="정답·해설 공개">
      <select value={settings.release} onChange={e => change("release", e.target.value)}>
        <option value="immediate">문제지와 함께</option>
        <option value="deadline">정해 둔 시각에</option>
        <option value="manual">선생님이 공개할 때</option>
      </select>
    </Field>
    {settings.release === "deadline" && <Field label="정답·해설 공개 시각 (KST)" details="문제지는 이 시각이 지나도 열람할 수 있어요.">
      <input type="datetime-local" {...dateInputLimits} value={draftDate(settings.closesAt)} onChange={e => changeDate("closesAt", e.target.value)} />
    </Field>}
  </div>;
  const practice = isPractice(settings);
  // A practice exam starts without a time limit; returning to an exam keeps answers hidden until the teacher releases them.
  function chooseMode(mode) {
    if (mode === settings.mode) return;
    change(mode === "practice" ? {mode, durationMinutes: 0} : {mode, release: settings.release === "immediate" ? "manual" : settings.release});
  }
  return <div className="qb-exam-form-grid">
    <fieldset className="qb-exam-mode-switch qb-exam-wide">
      <legend>시험 종류</legend>
      {MODES.map(([value, label, details]) => <label key={value} className={settings.mode === value ? "qb-exam-mode-selected" : undefined}>
        <input type="radio" name="exam-mode" value={value} checked={(settings.mode ?? "exam") === value} onChange={() => chooseMode(value)} />
        <span><strong>{label}</strong><small>{details}</small></span>
      </label>)}
    </fieldset>
    <Field label="제한 시간 (분)" details={practice ? "0은 시간 제한 없음 · 모의시험은 보통 제한 없이 둡니다" : "0은 시간 제한 없음"}>
      <input type="number" min="0" max="720" value={settings.durationMinutes} onChange={e => change("durationMinutes", Number(e.target.value))} />
    </Field>
    {practice ? <div className="qb-exam-field"><span>응시 횟수</span><p className="qb-exam-setting-fixed">제한 없음 <small>학생 한 명당 최대 {PRACTICE_ATTEMPT_LIMIT}회</small></p></div> :
      <Field label="최대 응시 횟수">
        <input type="number" min="1" max="50" value={settings.maxAttempts} onChange={e => change("maxAttempts", Number(e.target.value))} />
      </Field>}
    <Field label={practice ? "응시 시작 (KST, 선택)" : "응시 시작 (KST)"} details={practice ? "비워 두면 게시하자마자 풀 수 있습니다" : undefined}>
      <input type="datetime-local" {...dateInputLimits} value={draftDate(settings.opensAt)} onChange={e => changeDate("opensAt", e.target.value)} />
    </Field>
    <Field label={practice ? "응시 종료 (KST, 선택)" : "응시 종료 (KST)"} details={practice ? "비워 두면 기간 제한 없이 언제든 풉니다" : undefined}>
      <input type="datetime-local" {...dateInputLimits} value={draftDate(settings.closesAt)} onChange={e => changeDate("closesAt", e.target.value)} />
    </Field>
    {practice ? <div className="qb-exam-field qb-exam-wide"><span>정답·해설 공개</span><p className="qb-exam-setting-fixed">제출 직후 <small>모의시험은 제출하면 바로 점수·정답·해설을 보여 줍니다</small></p></div> :
      <Field label="정답·해설 공개" className="qb-exam-wide">
        <select value={settings.release} onChange={e => change("release", e.target.value)}>
          {Object.entries(RELEASES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>}
    {pdf ? <p className="qb-exam-muted qb-exam-wide">PDF 시험은 원본의 문항과 선택지 순서를 유지합니다.</p> : <>
      <label className="qb-exam-check"><input type="checkbox" checked={settings.shuffleQuestions} onChange={e => change("shuffleQuestions", e.target.checked)} /> 문항 순서 섞기</label>
      <label className="qb-exam-check"><input type="checkbox" checked={settings.shuffleChoices} onChange={e => change("shuffleChoices", e.target.checked)} /> 선택지 순서 섞기</label>
    </>}
    {practice && <label className="qb-exam-check qb-exam-ai-grading qb-exam-wide">
      <input type="checkbox" checked={settings.oneByOne !== false} onChange={e => change("oneByOne", e.target.checked)} />
      <span><strong>한 문제씩 풀기 허용</strong><small>학생이 한 문제를 풀 때마다 채점하고 정답·해설을 보여 줘요. 풀던 중에도 한 번에 풀기와 서로 바꿀 수 있어요(바꾸면 풀던 내용은 지워져요). 끄면 시험지 전체를 풀고 제출하는 방식만 써요.</small></span>
    </label>}
    <label className="qb-exam-check qb-exam-ai-grading qb-exam-wide">
      <input type="checkbox" checked={settings.aiGrading === true} onChange={e => change("aiGrading", e.target.checked)} />
      <span><strong>서술형 AI 채점</strong><small>답안을 제출하면 AI가 문항별 채점 기준에 맞춰 점수와 피드백을 매겨요. 한 문제씩 풀 때는 서술형 답안을 작성하고 다음을 누르면 채점해요. 선생님은 점수와 피드백을 고칠 수 있어요. 관리자가 AI 도우미를 켜 두어야 해요.</small></span>
    </label>
  </div>;
}

// 중복 정답: a single-choice question that accepts several answers; picking any one of them scores.
function SeveralAnswers({checked, onChange}) {
  return <label className="qb-exam-check"><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} /> 중복 정답 인정 <small className="qb-exam-muted">표시한 정답 중 하나만 골라도 맞아요</small></label>;
}

function Options({question, update, remember, found}) {
  const multiple = question.type === "multiple";
  const inline = Boolean(question.inlineChoices);
  // Shown on while the question has several answers, or right after the teacher turns it on.
  const [severalFor, setSeveralFor] = useState(null);
  const several = !multiple && (question.correct.length > 1 || severalFor === question.id);
  const many = multiple || several;
  function toggle(index) {
    const current = [...question.correct];
    update({correct: many ? current.includes(index) ? current.filter(value => value !== index) : [...current, index].sort((a, b) => a - b) : [index]});
  }

  function setSeveral(on) {
    setSeveralFor(on ? question.id : null);
    if (!on && question.correct.length > 1) {
      remember?.(`중복 정답을 끄고 ${NUMBERS[question.correct[0]] ?? question.correct[0] + 1}번만 정답으로 남겼습니다.`);
      update({correct: question.correct.slice(0, 1)});
    }
  }

  function resize(count) {
    update({choices: Array.from({length: count}, (_, index) => question.choices[index] ?? ""), correct: question.correct.filter(index => index < count)});
  }

  function setInline(on) {
    if (!on) {
      update({inlineChoices: false});
      return;
    }
    if (question.choices.some(choice => choice.trim())) remember?.("선택지 내용을 비우고 번호만 남겼습니다.");
    const count = found >= 2 ? found : Math.max(question.choices.length, 5);
    update({inlineChoices: true, choices: Array(count).fill(""), correct: question.correct.filter(index => index < count)});
  }

  if (inline) return <fieldset className="qb-exam-option-editor">
    <legend>선택지와 정답</legend>
    <label className="qb-exam-check"><input type="checkbox" checked onChange={() => setInline(false)} /> 선지를 문제·지문 안에 넣기</label>
    <p>문제나 지문에서 선지로 쓸 부분을 고르고 <strong>① 선지</strong> 버튼을 누르면 번호와 밑줄이 함께 들어갑니다. 학생은 번호만 고릅니다.</p>
    <div className="qb-exam-inline-choice-editor" role="group" aria-label={many ? "정답 번호 (여러 개)" : "정답 번호"}>
      {question.choices.map((_, index) => <button type="button" key={index} aria-pressed={question.correct.includes(index)} aria-label={`${index + 1}번을 정답으로 ${question.correct.includes(index) ? "지정됨" : "지정"}`} onClick={() => toggle(index)}>{NUMBERS[index]}</button>)}
    </div>
    <div className="qb-exam-inline-actions">
      <label className="qb-exam-inline-count">선지 개수
        <select value={question.choices.length} onChange={event => resize(Number(event.target.value))}>
          {Array.from({length: 11}, (_, index) => index + 2).map(count => <option key={count} value={count}>{count}개</option>)}
        </select>
      </label>
      {found >= 2 && found !== question.choices.length && <button type="button" className="qb-exam-button" onClick={() => resize(found)}>본문의 ①~{NUMBERS[found - 1]}에 맞추기</button>}
    </div>
    {!multiple && <SeveralAnswers checked={several} onChange={setSeveral} />}
  </fieldset>;

  function remove(index) {
    remember?.(`${index + 1}번 선택지를 삭제했습니다.`);
    update({
      choices: question.choices.filter((_, i) => i !== index),
      correct: question.correct.filter(i => i !== index).map(i => i > index ? i - 1 : i),
    });
  }

  return <fieldset className="qb-exam-option-editor">
    <legend>선택지와 정답</legend>
    <label className="qb-exam-check"><input type="checkbox" checked={false} onChange={() => setInline(true)} /> 선지를 문제·지문 안에 넣기</label>
    {!multiple && <SeveralAnswers checked={several} onChange={setSeveral} />}
    <p>{several ? "정답으로 인정할 선택지를 모두 표시하세요." : "정답인 선택지의 번호를 표시하세요."}</p>
    {question.choices.map((choice, index) => <div className="qb-exam-input-row" key={index}>
      <label className="qb-exam-choice-mark">
        <input aria-label={`선택지 ${index + 1}번을 정답으로 지정`} type={many ? "checkbox" : "radio"} checked={question.correct.includes(index)} name={many ? undefined : `correct-${question.id}`} onChange={() => toggle(index)} />
        {NUMBERS[index] ?? index + 1}
      </label>
      <input aria-label={`선택지 ${index + 1}`} value={choice} onChange={e => update({choices: question.choices.map((value, i) => i === index ? e.target.value : value)})} />
      <IconButton label="선택지 삭제" icon={Trash2} onClick={() => remove(index)} disabled={question.choices.length <= 2} />
    </div>)}
    <button className="qb-exam-button" type="button" disabled={question.choices.length >= 12} onClick={() => update({choices: [...question.choices, ""]})}><Plus size={15} /> 선택지 추가</button>
  </fieldset>;
}

function CodeCases({cases, update}) {
  return <fieldset className="qb-exam-option-editor">
    <legend>자동 채점 테스트</legend>
    <p>학생은 JavaScript <code>solve(input)</code> 함수를 작성합니다. 입력은 문자열이며 반환값을 아래 예상 출력과 비교합니다.</p>
    {cases.map((entry, index) => <div className="qb-exam-test-case" key={index}>
      <Field label={`입력 ${index + 1}`}><textarea rows="2" value={entry.input} onChange={e => update(cases.map((value, i) => i === index ? {...value, input: e.target.value} : value))} /></Field>
      <Field label="예상 출력"><textarea rows="2" value={entry.output} onChange={e => update(cases.map((value, i) => i === index ? {...value, output: e.target.value} : value))} /></Field>
      <IconButton label="테스트 삭제" icon={Trash2} onClick={() => update(cases.filter((_, i) => i !== index))} />
    </div>)}
    <button type="button" className="qb-exam-button" disabled={cases.length >= 10} onClick={() => update([...cases, {input: "", output: ""}])}><Plus size={15} /> 테스트 추가</button>
  </fieldset>;
}

function TableEditor({rows, update}) {
  const width = rows[0]?.length ?? 2;
  return <div className="qb-exam-table-editor">
    {rows.length > 0 && <div className="qb-exam-table-wrap">
      <table aria-label="표 편집"><tbody>{rows.map((row, y) => <tr key={y}>
        {row.map((cell, x) => <td key={x}><input aria-label={`${y + 1}행 ${x + 1}열`} value={cell} onChange={e => update(rows.map((r, index) => index === y ? r.map((c, index) => index === x ? e.target.value : c) : r))} /></td>)}
        <td><IconButton label={`${y + 1}행 삭제`} icon={Trash2} onClick={() => update(rows.filter((_, index) => index !== y))} /></td>
      </tr>)}</tbody></table>
    </div>}
    <div className="qb-exam-inline-actions">
      <button type="button" className="qb-exam-button" disabled={rows.length >= 40} onClick={() => update([...rows, Array(width).fill("")])}><Plus size={15} /> 행 추가</button>
      {rows.length > 0 && <>
        <button type="button" className="qb-exam-button" disabled={width >= 15} onClick={() => update(rows.map(row => [...row, ""]))}><Plus size={15} /> 열 추가</button>
        <button type="button" className="qb-exam-button" disabled={width <= 1} onClick={() => update(rows.map(row => row.slice(0, -1)))}>마지막 열 삭제</button>
      </>}
    </div>
  </div>;
}

function QuestionEditor({question, passages, update, showError, remember, rubricIssue}) {
  const [preview, setPreview] = useState(false);
  const choiceType = ["single", "multiple"].includes(question.type);
  const [imageError, setImageError] = useState("");
  useEffect(() => {
    if (rubricIssue) setPreview(false);
  }, [rubricIssue]);
  function changeType(type) {
    update({type, partialCredit: type === "essay" ? false : undefined, correct: [],
      choices: ["single", "multiple"].includes(type) && question.choices.length < 2 ? ["", "", "", "", ""] : question.choices});
  }

  function upload(file) {
    if (!file) return;
    setImageError("");
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type) || file.size > 374_000) {
      setImageError("374 KB 이하 PNG, JPG, WebP, GIF 파일을 선택하세요.");
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => update({imageUrl: reader.result}));
    reader.addEventListener("error", () => showError("이미지를 읽지 못했습니다."));
    reader.readAsDataURL(file);
  }

  return <div className="qb-exam-question-edit">
    <button type="button" className="qb-exam-button qb-exam-preview-toggle" onClick={() => setPreview(!preview)}><Eye size={16} /> {preview ? "편집으로 돌아가기" : "미리보기"}</button>
    {preview ? <div className="qb-exam-preview">
      <QuestionBody question={question} passage={passages.find(passage => passage.id === question.passageId)} />
      <ChoiceList question={question} />
    </div> : <>
      <div className="qb-exam-form-grid">
        <Field label="문항 유형"><select value={question.type} onChange={e => changeType(e.target.value)}>
          {Object.entries(TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></Field>
        <Field label="배점" details="소수점 둘째 자리까지 (예: 2.5)"><DecimalInput min={0.01} max={100} value={question.points} onValue={points => update({points})} /></Field>
        <Field label="공통 지문" className="qb-exam-wide"><select value={question.passageId || ""} onChange={e => update({passageId: e.target.value || null})}>
          <option value="">연결된 지문 없음</option>
          {passages.map((passage, index) => <option key={passage.id} value={passage.id}>{passage.title || `지문 ${index + 1}`}</option>)}
        </select></Field>
        <Field label="문제" details="수식은 $…$·$$…$$, 밑줄은 __글자__, 굵게는 **글자**, 네모 칸은 [[글자]], 드러냄표는 ^^글자^^, 코드는 ```python처럼 언어를 붙여 백틱 3개로 감싸세요(```출력은 실행 결과). 글상자, 왼쪽·오른쪽 [A] 구간, 정렬은 '지문 서식'에서, 그래프는 '그래프' 버튼으로 넣어요." className="qb-exam-wide">
          <MarkupArea marks={choiceType} rows="4" placeholder="예) 다음 글의 밑줄 친 부분 중, 어법상 틀린 것은?" value={question.prompt} onChange={prompt => update({prompt})} />
        </Field>
        <Field label="문항 지문" details="이 문항에만 쓰는 지문입니다. 여러 문항이 함께 보는 지문은 '공통 지문'에서 만드세요." className="qb-exam-wide">
          <MarkupArea marks={choiceType} rows={question.passage ? 8 : 3} placeholder="지문이 필요하면 입력하세요" value={question.passage ?? ""} onChange={passage => update({passage})} />
        </Field>
      </div>
      {choiceType && <Options question={question} update={update} remember={remember} found={countChoiceMarks(question.prompt, question.passage ?? "", passages.find(passage => passage.id === question.passageId)?.content ?? "")} />}
      {question.type === "short" && <Field label="허용 정답" details="정답으로 인정할 표현을 한 줄에 하나씩 입력하세요.">
        <textarea rows="3" value={question.correct.join("\n")} onChange={e => update({correct: e.target.value.split("\n")})} />
      </Field>}
      {question.type === "code" && <CodeCases cases={question.testCases ?? []} update={testCases => update({testCases, language: "javascript"})} />}
      <details className="qb-exam-editor-details">
        <summary>이미지와 표</summary>
        <div className="qb-exam-stack">
          <Field label="이미지 파일"><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => {
            upload(e.target.files?.[0]);
            e.target.value = "";
          }} /></Field>
          {imageError && <p role="alert" className="qb-exam-error">{imageError}</p>}
          {question.imageUrl && <div className="qb-exam-inline-actions"><IconButton label="이미지 제거" icon={Trash2} onClick={() => update({imageUrl: ""})} /></div>}
          <TableEditor rows={question.table ?? []} update={table => update({table})} />
        </div>
      </details>
      <Field label={question.type === "essay" ? "모범 답안" : "정답 해설"} details={question.type === "essay" ? "정답이 공개되면 학생도 봅니다." : undefined}>
        <MarkupArea rows="3" placeholder={question.type === "essay" ? "모범 답안이나 풀이를 입력하세요" : "정답 근거 또는 풀이를 입력하세요"} value={question.explanation} onChange={explanation => update({explanation})} />
      </Field>
      {question.type === "essay" && <>
        <EssayPartialCreditSwitch question={question} update={update} />
        <EssayRubricField question={question} update={update} focusRequest={rubricIssue} />
      </>}
    </>}
  </div>;
}

function PassageEditor({passages, update, remove}) {
  return <div className="qb-exam-stack">
    {passages.length === 0 && <p className="qb-exam-muted">지문을 추가한 뒤 각 문제에서 지문을 연결할 수 있습니다.</p>}
    {passages.map((passage, index) => <div className="qb-exam-edit-passage" key={passage.id}>
      <div className="qb-exam-subhead"><h4>지문 {index + 1}</h4><IconButton label={`지문 ${index + 1} 삭제`} icon={Trash2} onClick={() => remove(passage.id)} /></div>
      <Field label="지문 제목"><input value={passage.title} onChange={e => update(passages.map(item => item.id === passage.id ? {...item, title: e.target.value} : item))} /></Field>
      <Field label="지문 내용"><MarkupArea marks rows="7" value={passage.content} onChange={content => update(passages.map(item => item.id === passage.id ? {...item, content} : item))} /></Field>
    </div>)}
    <button type="button" className="qb-exam-button" disabled={passages.length >= 100} onClick={() => update([...passages, {id: crypto.randomUUID(), title: "", content: ""}])}><Plus size={15} /> 지문 추가</button>
  </div>;
}

export default function ExamEditor({exam, base, api, onBack, onSaved}) {
  const [draft, setDraft] = useState(exam ? {...defaultExam, ...exam, settings: {...emptySettings, ...exam.settings}} : defaultExam);
  const [tab, setTab] = useState(exam ? "questions" : "details");
  const [selected, setSelected] = useState(exam?.questions[0]?.id ?? "");
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [rubricIssue, setRubricIssue] = useState(null);
  const [status, setStatus] = useState("");
  const [undo, setUndo] = useState(null);
  const pdf = draft.format === "pdf";
  const pdfOnly = pdf && draft.questions.length === 0;
  const publishLabel = pdfOnly ? "PDF 열람용 게시" : exam?.publishedAt ? "변경사항 게시" : "게시하기";
  const questionIndex = draft.questions.findIndex(question => question.id === selected);
  const question = draft.questions[questionIndex];
  const rubricIndex = rubricIssue ? draft.questions.findIndex(item => item.id === rubricIssue.id && needsRubric(item)) : -1;
  const activeRubricIssue = rubricIndex < 0 ? null : rubricIssue;
  const rubricNumber = pdf ? draft.questions[rubricIndex]?.number?.trim() || rubricIndex + 1 : rubricIndex + 1;
  const displayError = error || (activeRubricIssue && `${rubricNumber}번 문항의 부분점수를 허용하려면 채점 기준을 입력하세요.`);

  const questionPanel = useRef(null);
  const editorBar = useRef(null);
  const workspace = useRef(null);
  // The question list sticks just below the sticky save bar, whatever height the bar wraps to.
  useEffect(() => {
    const bar = editorBar.current;
    if (!bar) return;
    const observer = new ResizeObserver(() => workspace.current?.style.setProperty("--qb-editor-bar", `${bar.offsetHeight}px`));
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  const titleInput = useRef(null);
  const operationLock = useRef(false);
  const alternateDrafts = useRef({});
  useUnsavedWarning("저장하지 않은 시험 변경사항이 있습니다. 나갈까요?", dirty || Boolean(pending));

  function focusQuestion() {
    requestAnimationFrame(() => questionPanel.current?.querySelector('textarea')?.focus());
  }

  const keyboard = useEffectEvent(event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || document.querySelector("dialog[open]")) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === "s") {
      event.preventDefault();
      save(false);
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        (event.code === "KeyN" || key === "n")) {
      event.preventDefault();
      if (!pending && draft.questions.length < 100) newItem();
    }
  });

  useEffect(() => {
    const onKeyDown = event => keyboard(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function change(partial) {
    setDraft(current => ({...current, ...partial}));
    setDirty(true);
  }

  function updateQuestion(partial) {
    setDraft(current => ({...current, questions: current.questions.map(item => item.id === selected ? {...item, ...partial} : item)}));
    setDirty(true);
  }

  function newItem() {
    if (operationLock.current || draft.questions.length >= 100) return;
    if (pdf) {
      change({questions: [...draft.questions, newPdfQuestion(nextPdfNumber(draft.questions))]});
      setTab("questions");
      requestAnimationFrame(() => questionPanel.current?.querySelector("tbody tr:last-child input")?.focus());
      return;
    }
    const item = newQuestion();
    change({questions: [...draft.questions, item]});
    setSelected(item.id);
    setTab("questions");
    focusQuestion();
  }

  // Keeps the questions and passages as they were before a deletion so it can be undone.
  function remember(message) {
    setUndo({message, questions: draft.questions, passages: draft.passages, selected});
  }

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 12000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  function restore() {
    if (!undo) return;
    change({questions: undo.questions, passages: undo.passages});
    setSelected(undo.selected);
    setUndo(null);
    setStatus("삭제를 되돌렸습니다.");
  }

  function deleteItem() {
    remember(`${questionIndex + 1}번 문항을 삭제했습니다.`);
    const questions = draft.questions.filter(item => item.id !== selected);
    setSelected(questions[Math.min(questionIndex, questions.length - 1)]?.id ?? "");
    change({questions});
  }

  function duplicateItem() {
    const item = {...question, id: crypto.randomUUID()};
    change({questions: [...draft.questions.slice(0, questionIndex + 1), item, ...draft.questions.slice(questionIndex + 1)]});
    setSelected(item.id);
    focusQuestion();
  }

  function chooseFormat(format) {
    if (draft.id || draft.format === format) return;
    alternateDrafts.current[draft.format] = {
      questions: draft.questions, passages: draft.passages,
      shuffleQuestions: draft.settings.shuffleQuestions, shuffleChoices: draft.settings.shuffleChoices,
    };
    const alternate = alternateDrafts.current[format];
    change({
      format, questions: alternate?.questions ?? [], passages: alternate?.passages ?? [],
      settings: {...draft.settings, shuffleQuestions: Boolean(alternate?.shuffleQuestions), shuffleChoices: Boolean(alternate?.shuffleChoices)},
    });
  }

  function requireTitle(candidate) {
    if (candidate.title.trim()) return true;
    setTab("details");
    setError("시험 이름을 입력하세요.");
    requestAnimationFrame(() => titleInput.current?.focus());
    return false;
  }

  async function runOperation(label, action) {
    if (operationLock.current) return;
    operationLock.current = true;
    setError("");
    setRubricIssue(null);
    setStatus("");
    setPending(label);
    try {
      await action();
    } catch (failure) {
      setError(failure.message || "시험을 저장하지 못했습니다.");
    } finally {
      operationLock.current = false;
      setPending("");
    }
  }

  async function persist(candidate) {
    const {documents: ignoredDocuments, ...body} = candidate;
    body.questions = candidate.questions.map(item => ({
      ...item, correct: item.type === "short" ? item.correct.map(value => value.trim()).filter(Boolean) : item.correct,
    }));
    const {exam: saved} = candidate.id ? await api(`${base}/${candidate.id}`, method("PUT", body)) : await api(base, method("POST", body));
    return saved;
  }

  async function save(publish) {
    if (operationLock.current || !requireTitle(draft)) return;
    if (pdf) {
      const numbers = draft.questions.map((item, index) => item.number?.trim() || String(index + 1));
      if (new Set(numbers).size !== numbers.length) {
        setTab("questions");
        setError("채점표의 문항 번호가 겹칩니다. PDF의 문항 번호를 확인하세요.");
        return;
      }
      if (publish && !draft.documents?.question) {
        setTab("documents");
        setError("게시하기 전에 시험지 PDF를 올려 주세요.");
        return;
      }
      if (publish && pdfOnly && draft.settings.release === "deadline" && !draft.settings.closesAt) {
        setTab("details");
        setError("정답·해설을 공개할 시각을 지정해 주세요.");
        return;
      }
    }
    if (publish) {
      const incomplete = draft.questions.find(needsRubric);
      if (incomplete) {
        setError("");
        setRubricIssue({id: incomplete.id});
        setTab("questions");
        if (!pdf) setSelected(incomplete.id);
        return;
      }
    }
    runOperation(publish ? "게시 중…" : "저장 중…", async () => {
      const saved = await persist(draft);
      setDraft(saved);
      setDirty(false);
      if (publish) {
        const published = await api(`${base}/${saved.id}/publish`, method("POST"));
        onSaved(published.exam, pdfOnly ? "PDF를 열람용으로 게시했습니다." : exam?.publishedAt ? "시험 변경사항을 게시했습니다." : "시험을 게시했습니다.");
      } else {
        onSaved(saved, "초안을 저장했습니다.");
      }
    });
  }

  function uploadDocument(kind, file) {
    if (operationLock.current) return;
    if (!/\.pdf$/i.test(file.name) || !file.size || file.size > maxPdfBytes) {
      setError("16 MB 이하의 PDF 파일을 선택하세요.");
      return;
    }
    const candidate = !draft.title.trim() && kind === "question"
      ? {...draft, title: file.name.replace(/\.pdf$/i, "").trim().slice(0, 160)}
      : draft;
    if (!requireTitle(candidate)) return;
    runOperation("PDF 업로드 중…", async () => {
      let id = draft.id;
      if (!id) {
        const saved = await persist(candidate);
        id = saved.id;
        setDraft(saved);
        setDirty(false);
      }
      const response = await fetch(`${base}/${id}/documents/${kind}`, {
        method: "POST",
        credentials: "same-origin",
        headers: {"Content-Type": "application/pdf", "X-QB-File-Name": encodeURIComponent(file.name)},
        body: file,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.exam) throw new Error(data?.error || "PDF를 올리지 못했습니다.");
      setDraft(current => ({...current, documents: data.exam.documents}));
      setStatus("PDF를 저장했습니다.");
    });
  }

  function deleteDocument(kind) {
    runOperation("PDF 삭제 중…", async () => {
      const {exam: saved} = await api(`${base}/${draft.id}/documents/${kind}`, method("DELETE"));
      setDraft(current => ({...current, documents: saved.documents}));
      setStatus("PDF 첨부를 제거했습니다.");
    });
  }

  return <div className="qb-exam-workspace" ref={workspace}>
    <header className="qb-exam-page-heading qb-exam-editor-bar" ref={editorBar}>
      <div>
        <button type="button" className="qb-exam-back" disabled={Boolean(pending)} onClick={() => (!dirty || window.confirm("저장하지 않은 변경사항이 있습니다. 나갈까요?")) && onBack()}><ArrowLeft size={16} /> {exam?.id ? "시험 정보" : "시험 목록"}</button>
        <div className="qb-exam-card-title"><h2>{draft.title || "새 시험 만들기"}</h2>{isPractice(draft.settings) && <span className="qb-exam-tag qb-exam-tag-practice">모의시험</span>}{dirty && <span className="qb-exam-tag qb-exam-dirty">저장 안 됨</span>}</div>
        <p>{exam?.publishedAt ? "기존에 시작한 응시에는 게시 당시의 문항과 채점 기준이 유지됩니다." : "시험 설정을 정하고 클래스 학생에게 게시하세요."}</p>
      </div>
      <div className="qb-exam-inline-actions">
        <button type="button" className="qb-exam-button" disabled={Boolean(pending)} onClick={() => save(false)} aria-keyshortcuts="Control+s Meta+s" title="Ctrl 또는 ⌘ + S">초안 저장</button>
        <button type="button" className="qb-exam-button qb-exam-primary" disabled={Boolean(pending)} onClick={() => save(true)}>{pending || publishLabel}</button>
      </div>
    </header>
    {displayError && <p role="alert" className="qb-exam-error">{displayError}</p>}
    {status && <p role="status" className="qb-pdf-editor-status">{status}</p>}
    {undo && <div className="qb-exam-undo qb-reveal" role="status">
      <span>{undo.message}</span>
      <button type="button" className="qb-exam-button" onClick={restore}><RotateCcw size={15} /> 되돌리기</button>
      <button type="button" className="qb-exam-icon-only" aria-label="알림 닫기" onClick={() => setUndo(null)}><X size={15} /></button>
    </div>}
    <fieldset className="qb-exam-editor-body" disabled={Boolean(pending)}>
      <div className="qb-exam-tabs" aria-label="시험 편집 항목">
        {(pdf ? [["details", "시험 설정"], ["documents", "PDF 첨부"], ["questions", `채점표 ${draft.questions.length}`]]
          : [["details", "시험 설정"], ["questions", `문항 ${draft.questions.length}`], ["passages", `공통 지문 ${draft.passages.length}`]]).map(([id, label]) =>
          <button type="button" aria-pressed={tab === id} key={id} onClick={() => setTab(id)}>{label}</button>
        )}
      </div>
      {tab === "details" && <section className="qb-exam-panel qb-exam-stack">
        <fieldset className="qb-pdf-format-switch">
          <legend>시험 제작 방식</legend>
          {draft.id ? <p>{pdf ? "PDF 시험지" : "직접 출제"}</p> : <div>
            <label><input type="radio" name="exam-format" checked={!pdf} onChange={() => chooseFormat("authored")} /> 직접 출제</label>
            <label><input type="radio" name="exam-format" checked={pdf} onChange={() => chooseFormat("pdf")} /> PDF 시험지</label>
          </div>}
          {pdf && <div className="qb-exam-subhead">
            <p className="qb-exam-muted">PDF를 열람용으로 게시할 수 있어요. 온라인 답안을 받으려면 채점표에 문항을 추가하세요.</p>
            <button type="button" className="qb-exam-button" onClick={() => setTab("documents")}>PDF 첨부 <ArrowRight size={16} /></button>
          </div>}
        </fieldset>
        <hr />
        <div className="qb-exam-form-grid">
          <Field label="시험 이름" className="qb-exam-wide"><input ref={titleInput} autoComplete="off" value={draft.title} onChange={e => change({title: e.target.value})} placeholder="예: 12월 수학 모의고사" /></Field>
          <Field label="과목"><select value={draft.subject} onChange={e => change({subject: e.target.value})}>
            {SUBJECTS.map(subject => <option key={subject}>{subject}</option>)}
          </select></Field>
          <Field label="상세 과목 이름" details="선택 입력"><input maxLength="80" value={draft.subjectLabel ?? ""} onChange={e => change({subjectLabel: e.target.value})} placeholder="예: 미적분" /></Field>
          <Field label="시험 안내" className="qb-exam-wide"><textarea rows="3" value={draft.description} onChange={e => change({description: e.target.value})} placeholder="학생이 응시 전에 읽을 안내를 작성하세요" /></Field>
        </div>
        <hr />
        <Settings pdf={pdf} pdfOnly={pdfOnly} settings={draft.settings} change={(key, value) => change({settings: {...draft.settings, ...(typeof key === "object" ? key : {[key]: value})}})} />
      </section>}
      {pdf && tab === "documents" && <ExamDocuments draft={draft} endpoint={`${base}/${draft.id}`} pending={pending} onUpload={uploadDocument} onDelete={deleteDocument} onMarking={() => setTab("questions")} />}
      {pdf && <div ref={questionPanel} hidden={tab !== "questions"}>
        <ExamMarkingMap questions={draft.questions} onChange={questions => change({questions})} onAdd={newItem} CodeCases={CodeCases} rubricIssue={activeRubricIssue} />
      </div>}
      {!pdf && tab === "passages" && <section className="qb-exam-panel">
        <PassageEditor passages={draft.passages} update={passages => change({passages})} remove={id => {
          remember(`${draft.passages.findIndex(item => item.id === id) + 1}번 지문을 삭제했습니다.`);
          change({
            passages: draft.passages.filter(item => item.id !== id),
            questions: draft.questions.map(item => item.passageId === id ? {...item, passageId: null} : item),
          });
        }} />
      </section>}
      {!pdf && tab === "questions" && <div className="qb-exam-two-column">
        <aside className="qb-exam-panel qb-exam-question-list">
          <button type="button" className="qb-exam-button qb-exam-primary" disabled={draft.questions.length >= 100} onClick={newItem} aria-keyshortcuts="Alt+n" title="Alt + N"><Plus size={16} /> 문항 추가</button>
          {draft.questions.map((item, index) => <button type="button" key={item.id} aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
            <span>{String(index + 1).padStart(2, "0")}</span><span>{plainPreview(item.prompt.trim().split("\n")[0]) || TYPES[item.type]}<small>{TYPES[item.type]} · {item.points}점</small></span>
          </button>)}
        </aside>
        <section className="qb-exam-panel" ref={questionPanel}>
          {question ? <>
            <div className="qb-exam-subhead">
              <h3>문항 {questionIndex + 1}</h3>
              <div className="qb-exam-inline-actions">
                <IconButton label="문항 위로 이동" icon={ArrowUp} disabled={questionIndex === 0} onClick={() => change({questions: reorder(draft.questions, questionIndex, -1)})} />
                <IconButton label="문항 아래로 이동" icon={ArrowDown} disabled={questionIndex === draft.questions.length - 1} onClick={() => change({questions: reorder(draft.questions, questionIndex, 1)})} />
                <IconButton label="문항 복제" icon={Copy} disabled={draft.questions.length >= 100} onClick={duplicateItem} />
                <IconButton label="문항 삭제" icon={Trash2} onClick={deleteItem} />
              </div>
            </div>
            <QuestionEditor key={selected} question={question} passages={draft.passages} update={updateQuestion} showError={setError} remember={remember}
              rubricIssue={activeRubricIssue?.id === selected ? activeRubricIssue : null} />
          </> : <div className="qb-exam-empty"><h3>아직 문항이 없습니다</h3><p>문항을 추가해 시험지를 구성하세요.</p><button type="button" className="qb-exam-button" onClick={newItem}><Plus size={16} /> 첫 문항 추가</button></div>}
        </section>
      </div>}
    </fieldset>
  </div>;
}
