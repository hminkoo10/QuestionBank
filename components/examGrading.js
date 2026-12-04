"use client";

import {useEffect, useEffectEvent} from "react";

export const hasPendingGrading = attempt => Boolean(attempt?.codeGrading || attempt?.aiGrading);
export const hasReportedScore = attempt => attempt?.score != null && !attempt.codeGrading;

export function gradingStatus(attempt) {
  if (attempt.codeGrading) return "코드 자동 채점 중";
  if (attempt.aiGrading) return "AI 채점 중";
  return "";
}

// One request at a time, for as long as this view shows a pending grade.
export function useGradePolling(key, enabled, load, apply) {
  const update = useEffectEvent(async signal => {
    const result = await load(signal);
    if (!signal.aborted && result) apply(result);
  });
  useEffect(() => {
    if (!key || !enabled) return;
    const request = new AbortController();
    let timer;
    let tries = 0;
    const check = async () => {
      tries++;
      try { await update(request.signal); } catch {}
      if (!request.signal.aborted && tries < 100) timer = window.setTimeout(check, 3000);
    };
    timer = window.setTimeout(check, 2000);
    return () => {
      request.abort();
      window.clearTimeout(timer);
    };
  }, [key, enabled]);
}
