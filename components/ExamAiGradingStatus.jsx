export default function ExamAiGradingStatus({active, detail = "답안을 문항의 채점 기준과 비교하고 있어요."}) {
  return <>
    <span role="status" className="qb-visually-hidden">{active ? `AI 채점 중. ${detail}` : ""}</span>
    {active && <div className="qb-exam-ai-grading-note" aria-hidden="true">
      <span className="qb-exam-ai-grading-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <rect x="5" y="3.5" width="14" height="17" rx="2" opacity=".55" />
          <path className="qb-exam-ai-writing" pathLength="1" d="M8.5 8h7" />
          <path className="qb-exam-ai-writing" pathLength="1" d="M8.5 12h7" />
          <path className="qb-exam-ai-writing" pathLength="1" d="M8.5 16h4.5" />
        </svg>
      </span>
      <span><strong>AI 채점 중</strong><small>{detail}</small></span>
    </div>}
  </>;
}
