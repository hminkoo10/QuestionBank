"use client";

import {useId, useRef, useState} from "react";
import {ArrowDown, ArrowRight, ArrowUp, ClipboardPaste, Download, FileText, Plus, Trash2, Upload} from "lucide-react";
import {NUMBERS, TYPES} from "./examPresentation";
import DecimalInput from "./DecimalInput.jsx";
import {EssayPartialCreditSwitch, EssayRubricField} from "./EssayGradingFields.jsx";
import {mergePdfAnswerKey, newPdfQuestion, parsePdfAnswerKey, pdfChoices} from "./pdfAnswerKey";
import "./exam-document-editor.css";

const documentTypes = [
  ["question", "시험지 PDF", "문항이 담긴 원본 시험지를 올리세요."],
  ["answer", "정답지 PDF", "정답 공개 설정에 따라 학생에게 제공됩니다."],
  ["explanation", "해설지 PDF", "정답이 공개될 때 학생이 볼 수 있습니다."],
];

function sizeText(size) {
  if (size < 1024 * 1024) return Math.max(1, Math.round(size / 1024)) + " KB";
  return (size / (1024 * 1024)).toFixed(1) + " MB";
}

export function ExamDocuments({draft, endpoint, pending, onUpload, onDelete, onMarking}) {
  const questionCount = draft.questions.length;
  return <section className="qb-exam-panel qb-exam-stack qb-pdf-documents">
    <div className="qb-exam-subhead">
      <div><h3>시험 PDF</h3><p>PDF 파일당 최대 16 MB</p></div>
      <button type="button" className="qb-exam-button" disabled={Boolean(pending)} onClick={onMarking}>채점표 편집 <ArrowRight size={16} /></button>
    </div>
    <p className="qb-exam-muted">{questionCount
      ? `채점표에 ${questionCount}문항이 있어 학생이 온라인으로 답안을 제출할 수 있어요.`
      : "학생이 PDF를 열람하고 다운로드할 수 있어요. 온라인 답안을 받으려면 채점표에 문항을 추가하세요."}</p>
    {documentTypes.map(([kind, label, details]) => {
      const document = draft.documents?.[kind];
      return <section className="qb-pdf-document" key={kind} aria-label={label}>
        <div className="qb-pdf-document-icon"><FileText size={20} strokeWidth={1.7} /></div>
        <div className="qb-pdf-document-name">
          <div><strong>{label}</strong> {kind === "question" && <span className="qb-exam-tag">필수</span>}</div>
          <p>{document ? <>{document.name}<span> · {sizeText(document.size)}</span></> : details}</p>
        </div>
        <div className="qb-exam-inline-actions">
          <label className={"qb-exam-button qb-pdf-upload" + (pending ? " qb-pdf-upload-busy" : "")}>
            <Upload size={15} /> {document ? "교체" : "파일 선택"}
            <input type="file" aria-label={label + " " + (document ? "교체" : "선택")} accept=".pdf,application/pdf" disabled={Boolean(pending)} onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onUpload(kind, file);
            }} />
          </label>
          {document && <>
            <a href={endpoint + "/pdf?type=" + kind} className="qb-exam-button qb-exam-icon-button" download title={label + " 다운로드"} aria-label={label + " 다운로드"}><Download size={16} /></a>
            <button type="button" className="qb-exam-button qb-exam-icon-button qb-exam-text-danger" disabled={Boolean(pending)} title={label + " 삭제"} aria-label={label + " 삭제"} onClick={() => {
              if (window.confirm(label + " 첨부를 제거할까요?")) onDelete(kind);
            }}><Trash2 size={15} /></button>
          </>}
        </div>
      </section>;
    })}
  </section>;
}

export function nextPdfNumber(questions) {
  const numbers = questions.map(row => /^\d+$/.test(row.number) ? Number(row.number) : 0);
  return Math.max(0, ...numbers) + 1;
}

function MoveButton({icon: Icon, label, onClick, disabled}) {
  return <button type="button" className="qb-exam-button qb-exam-icon-button" aria-label={label} title={label} onClick={onClick} disabled={disabled}><Icon size={15} /></button>;
}

function ObjectiveKey({question, update, label}) {
  const selected = question.correct ?? [];
  const choices = question.choices?.length ? question.choices : pdfChoices();
  const single = question.type === "single";
  // 중복 정답: a single-choice question that accepts several answers.
  const [severalFor, setSeveralFor] = useState(null);
  const several = single && (selected.length > 1 || severalFor === question.id);
  function choose(index) {
    if (selected.includes(index)) update({correct: selected.filter(value => value !== index)});
    else update({correct: single && !several ? [index] : [...selected, index].sort((a, b) => a - b)});
  }
  function setSeveral(on) {
    setSeveralFor(on ? question.id : null);
    if (!on && selected.length > 1) update({correct: selected.slice(0, 1)});
  }
  return <div className="qb-pdf-objective" aria-label={label + " 정답"}>
    <div className="qb-pdf-choice-buttons">
      {choices.map((_, index) => <button key={index} type="button" className="qb-exam-button" aria-label={label + " 정답 " + (index + 1) + "번"} aria-pressed={selected.includes(index)} onClick={() => choose(index)}>{NUMBERS[index]}</button>)}
    </div>
    <label>선택지
      <select aria-label={label + " 선택지 개수"} value={choices.length} onChange={event => {
        const count = Number(event.target.value);
        update({choices: pdfChoices(count), correct: selected.filter(value => value < count)});
      }}>
        {Array.from({length: 11}, (_, index) => index + 2).map(count => <option key={count} value={count}>{count}개</option>)}
      </select>
    </label>
    {single && <label className="qb-exam-check" title="표시한 정답 중 하나만 골라도 맞아요"><input type="checkbox" aria-label={label + " 중복 정답 인정"} checked={several} onChange={event => setSeveral(event.target.checked)} /> 중복 정답</label>}
    {!selected.length && <span className="qb-exam-muted">수동 채점</span>}
  </div>;
}

function MarkingKey({question, update, label, CodeCases, rubricIssue}) {
  const [expanded, setExpanded] = useState(false);
  const details = useRef(null);
  const choice = question.type === "single" || question.type === "multiple";
  return <div className="qb-pdf-marking-cell">
    {choice && <ObjectiveKey question={question} label={label} update={update} />}
    {question.type === "short" && <textarea aria-label={label + " 허용 정답"} placeholder="한 줄에 하나씩 입력 · 빈칸은 수동 채점" rows="2" value={question.correct.join("\n")} onChange={event => update({correct: event.target.value.split("\n")})} />}
    {question.type === "essay" && <EssayPartialCreditSwitch question={question} label={label} update={partial => {
      update(partial);
      if (partial.partialCredit) details.current.open = true;
    }} />}
    {question.type === "code" && <span className="qb-exam-muted">{question.testCases?.length ? "테스트 " + question.testCases.length + "개" : "수동 채점"}</span>}
    <details ref={details} className="qb-exam-editor-details" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{question.type === "code" ? "코드 테스트와 해설" : question.type === "essay" ? "모범 답안과 채점 기준" : "해설 또는 채점 기준"}</summary>
      {(expanded || question.type === "essay") && <div className="qb-exam-stack">
        {question.type === "code" && <CodeCases cases={question.testCases ?? []} update={testCases => update({testCases, language: "javascript"})} />}
        {question.type === "essay" ? <>
          <textarea rows="3" aria-label={label + " 모범 답안"} placeholder="모범 답안 (정답 공개 때 학생도 봅니다)" value={question.explanation} onChange={event => update({explanation: event.target.value})} />
          <EssayRubricField question={question} update={update} label={label} focusRequest={rubricIssue} />
        </> : <textarea rows="3" aria-label={label + " 해설 또는 채점 기준"} placeholder="해설 또는 채점 기준" value={question.explanation} onChange={event => update({explanation: event.target.value})} />}
      </div>}
    </details>
  </div>;
}

export function ExamMarkingMap({questions, onChange, onAdd, CodeCases, rubricIssue}) {
  const [bulkText, setBulkText] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [blankCount, setBlankCount] = useState(10);
  const importId = useId();

  function importKey() {
    const {rows, errors} = parsePdfAnswerKey(bulkText);
    if (errors.length) {
      setFeedback({errors});
      return;
    }
    const next = mergePdfAnswerKey(questions, rows);
    if (next.length > 100) {
      setFeedback({errors: ["현재 채점표와 합쳐 문항이 100개를 넘습니다."]});
      return;
    }
    onChange(next);
    setBulkText("");
    setFeedback({count: rows.length});
  }

  function appendBlank() {
    if (!Number.isInteger(blankCount) || blankCount < 1 || questions.length + blankCount > 100) {
      setFeedback({errors: ["추가할 문항 수를 1부터 " + (100 - questions.length) + " 사이로 입력하세요."]});
      return;
    }
    const first = nextPdfNumber(questions);
    onChange([...questions, ...Array.from({length: blankCount}, (_, index) => newPdfQuestion(first + index))]);
    setFeedback({added: blankCount});
  }

  function move(index, offset) {
    const next = [...questions];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    onChange(next);
  }

  const points = Math.round(100 * questions.reduce((total, question) => total + Number(question.points ?? 0), 0)) / 100;

  return <div className="qb-exam-stack qb-pdf-map">
    <section className="qb-exam-panel qb-exam-stack">
      <div className="qb-exam-subhead"><div><h3>정답표 붙여넣기</h3><p>문항 번호가 같으면 기존 행을 수정합니다. 정답이 비어 있는 문항은 수동 채점합니다.</p></div></div>
      <div className="qb-exam-field">
        <label htmlFor={importId}>번호, 정답, 배점</label>
        <textarea id={importId} aria-describedby={importId + "-hint"} rows="5" maxLength="30000" value={bulkText} onChange={event => {setBulkText(event.target.value); setFeedback(null);}} placeholder={"1. ③ 3점\n2. ①④ 2점\n3. 단답: 17 | 십칠 2점 [p.2]\n4. 서술 5점\n5. 코드 4점"} />
        <small id={importId + "-hint"}>숫자 단답은 '단답:' 뒤에, 짧은 정답 목록은 ③ ② ⑤처럼 입력하세요. 쪽을 연결하려면 행 끝에 [p.2]처럼 표시하세요.</small>
      </div>
      <div className="qb-exam-inline-actions">
        <button type="button" className="qb-exam-button qb-exam-primary" onClick={importKey} disabled={!bulkText.trim()}><ClipboardPaste size={16} /> 채점표에 반영</button>
        <label className="qb-pdf-blank-count"><input aria-label="추가할 빈 문항 수" type="number" min="1" max={Math.max(1, 100 - questions.length)} value={blankCount} onChange={event => setBlankCount(Number(event.target.value))} />개</label>
        <button type="button" className="qb-exam-button" disabled={questions.length >= 100} onClick={appendBlank}>빈 문항 추가</button>
      </div>
      {feedback?.errors && <ul role="alert" className="qb-exam-error qb-pdf-import-errors">{feedback.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>}
      {feedback?.count && <p role="status">{feedback.count}개 문항을 채점표에 반영했습니다.</p>}
      {feedback?.added && <p role="status">빈 문항 {feedback.added}개를 추가했습니다.</p>}
    </section>
    <section className="qb-exam-panel qb-exam-stack">
      <div className="qb-exam-subhead">
        <div><h3>채점표</h3><p>{questions.length}문항 · {points}점</p></div>
        <button type="button" className="qb-exam-button" disabled={questions.length >= 100} onClick={onAdd} aria-keyshortcuts="Alt+n" title="Alt + N"><Plus size={16} /> 문항 추가</button>
      </div>
      {questions.length ? <div className="qb-exam-table-wrap qb-pdf-marking-table">
        <table aria-label="PDF 시험 채점표">
          <colgroup><col className="qb-pdf-col-number" /><col className="qb-pdf-col-type" /><col className="qb-pdf-col-page" /><col className="qb-pdf-col-points" /><col /><col className="qb-pdf-col-actions" /></colgroup>
          <thead><tr><th scope="col">번호</th><th scope="col">유형</th><th scope="col">PDF 쪽</th><th scope="col">배점</th><th scope="col">정답과 채점</th><th scope="col">순서</th></tr></thead>
          <tbody>{questions.map((question, index) => {
            const label = (question.number || index + 1) + "번 문항";
            const update = partial => onChange(questions.map(row => row.id === question.id ? {...row, ...partial} : row));
            return <tr key={question.id}>
              <td><input aria-label={label + " 번호"} value={question.number ?? ""} maxLength="20" onChange={event => update({number: event.target.value})} /></td>
              <td><select aria-label={label + " 유형"} value={question.type} onChange={event => {
                const type = event.target.value;
                update({type, partialCredit: type === "essay" ? false : undefined, correct: [],
                  choices: ["single", "multiple"].includes(type) ? pdfChoices(question.choices?.length || 5) : [], language: type === "code" ? "javascript" : null, testCases: []});
              }}>{Object.entries(TYPES).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></td>
              <td><input aria-label={label + " PDF 쪽"} type="number" min="1" max="10000" placeholder="—" value={question.page ?? ""} onChange={event => update({page: event.target.value ? Number(event.target.value) : null})} /></td>
              <td><DecimalInput aria-label={label + " 배점"} min={0.01} max={100} value={question.points} onValue={points => update({points})} /></td>
              <td><MarkingKey question={question} label={label} update={update} CodeCases={CodeCases}
                rubricIssue={rubricIssue?.id === question.id ? rubricIssue : null} /></td>
              <td><div className="qb-pdf-row-actions">
                <MoveButton icon={ArrowUp} label={label + " 위로 이동"} disabled={index === 0} onClick={() => move(index, -1)} />
                <MoveButton icon={ArrowDown} label={label + " 아래로 이동"} disabled={index === questions.length - 1} onClick={() => move(index, 1)} />
                <MoveButton icon={Trash2} label={label + " 삭제"} onClick={() => onChange(questions.filter(row => row.id !== question.id))} />
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div> : <p className="qb-exam-muted">PDF의 문항 번호에 맞춰 답안표를 설정하세요.</p>}
    </section>
  </div>;
}
