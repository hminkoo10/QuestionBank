"use client";

import {useDeferredValue} from "react";
import {TriangleAlert} from "lucide-react";
import {ChoiceList, ExamText, KeyText, QuestionBody} from "./examPresentation";
import ReadingPassage from "./ReadingPassage.jsx";
import {formulaProblems} from "../lib/exam-math.js";

// The editor's live preview: the question as the student sees it, redrawn as the teacher types,
// with the answer key and explanation under it and a note on any formula that does not read.

function Problems({texts}) {
  const {broken, unpaired} = formulaProblems(...texts);
  if (!broken.length && !unpaired) return null;
  return <div className="qb-question-live-warning" role="status">
    <TriangleAlert size={15} aria-hidden="true" />
    <div>
      {broken.length > 0 && <p>수식을 읽지 못했어요: {broken.slice(0, 3).map(formula => <code key={formula}>{formula.length > 40 ? formula.slice(0, 40) + "…" : formula}</code>)}{broken.length > 3 && ` 외 ${broken.length - 3}개`}<br /><small>괄호 {"{ }"}의 짝과 \명령 이름을 확인하세요.</small></p>}
      {unpaired && <p>짝이 맞지 않는 <code>$</code>가 있어요. <small>수식은 $x+1$처럼 앞뒤에 하나씩 넣어요.</small></p>}
    </div>
  </div>;
}

function AnswerKey({question}) {
  const choice = ["single", "multiple"].includes(question.type);
  const shortAnswers = question.type === "short" ? question.correct.map(value => value.trim()).filter(Boolean) : null;
  const missing = choice ? question.correct.length === 0 : shortAnswers ? shortAnswers.length === 0 : false;
  const essay = question.type === "essay";
  return <section className="qb-question-live-answer" aria-label="정답과 해설">
    <h4>{essay ? "모범 답안" : "정답과 해설"}<small>학생은 정답이 공개된 뒤에 봐요</small></h4>
    {(choice || shortAnswers) && (missing
      ? <p className="qb-question-live-missing"><TriangleAlert size={14} aria-hidden="true" /> 정답을 아직 정하지 않았어요.</p>
      : <div className="qb-question-live-key"><strong>정답</strong><KeyText question={shortAnswers ? {...question, correct: shortAnswers} : question} /></div>)}
    {question.type === "code" && <p className="qb-exam-muted">자동 채점 테스트 {question.testCases?.length ?? 0}개</p>}
    {question.explanation?.trim() ? <ExamText>{question.explanation}</ExamText> : <p className="qb-exam-muted">{essay ? "모범 답안이 없어요." : "해설이 없어요."}</p>}
  </section>;
}

export function QuestionPreview({question, number, passage}) {
  // Typing stays quick: the preview catches up with the deferred copy.
  const shown = useDeferredValue(question);
  const shared = useDeferredValue(passage);
  const empty = !shown.prompt.trim() && !shown.passage?.trim() && !shared && !shown.imageUrl && !shown.table?.length;
  return <aside className="qb-question-live" aria-label="학생 화면 미리보기">
    <header><strong>미리보기</strong><small>학생에게 보이는 모양 · 입력하는 대로 바뀌어요</small></header>
    <Problems texts={[shown.prompt, shown.passage, ...(["single", "multiple"].includes(shown.type) && !shown.inlineChoices ? shown.choices : []), shown.explanation, ...(shown.table ?? []).flat()]} />
    <div className="qb-exam-preview qb-question-live-paper">
      {empty ? <p className="qb-exam-muted">문제를 입력하면 여기에 시험지처럼 보여요.</p> : <>
        <QuestionBody question={shown} passage={shared} number={number} />
        <ChoiceList question={shown} showAnswer />
      </>}
    </div>
    <AnswerKey question={shown} />
  </aside>;
}

export function PassagePreview({passage}) {
  const shown = useDeferredValue(passage);
  return <aside className="qb-question-live" aria-label="지문 미리보기">
    <header><strong>미리보기</strong><small>학생에게 보이는 모양</small></header>
    <Problems texts={[shown.content]} />
    <div className="qb-exam-preview qb-question-live-paper">
      {shown.content.trim() ? <ReadingPassage title={shown.title || "공통 지문"} showTitle={Boolean(shown.title)} toolbar={false}>
        <ExamText passage>{shown.content}</ExamText>
      </ReadingPassage> : <p className="qb-exam-muted">지문을 입력하면 여기에 보여요.</p>}
    </div>
  </aside>;
}
