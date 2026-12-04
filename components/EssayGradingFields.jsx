import {useEffect, useId, useRef} from "react";

export function EssayPartialCreditSwitch({question, update, label}) {
  const hint = useId();
  const allowed = question.partialCredit !== false;
  return <div className="qb-exam-essay-mode">
    <label className="qb-exam-check">
      <input type="checkbox" role="switch" aria-label={label ? `${label} AI 부분점수 허용` : undefined}
        aria-describedby={hint} checked={allowed} onChange={event => update({partialCredit: event.target.checked})} />
      <strong>AI 부분점수 허용</strong>
    </label>
    <small id={hint}>{allowed ? "AI가 채점 기준에 따라 부분점수를 줄 수 있어요." : "AI는 0점 또는 만점으로 채점해요."}</small>
  </div>;
}

export function EssayRubricField({question, update, label, focusRequest}) {
  const id = useId();
  const input = useRef(null);
  useEffect(() => {
    if (!focusRequest) return;
    const field = input.current;
    const details = field.closest("details");
    if (details) details.open = true;
    field.focus();
  }, [focusRequest]);

  return <div className="qb-exam-field">
    <label htmlFor={id}>채점 기준</label>
    <textarea ref={input} id={id} aria-label={label ? `${label} 채점 기준` : undefined} aria-describedby={id + "-hint"}
      aria-invalid={focusRequest ? true : undefined} rows={label ? 3 : 4} maxLength={5000}
      placeholder="예) 핵심 개념 2점, 근거 1점" value={question.rubric ?? ""} onChange={event => update({rubric: event.target.value})} />
    <small id={id + "-hint"}>
      {question.partialCredit === true ? "부분점수를 허용하려면 게시 전에 입력하세요." : "선택 입력입니다."} 학생에게는 보이지 않아요.
    </small>
  </div>;
}
