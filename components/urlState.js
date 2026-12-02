'use client';

import { useEffect, useRef } from 'react';

// Views that live in the address bar. Each screen change writes them with writeQuery, and the
// browser's back and forward buttons replay them through useHistoryNavigation.
const navigateEvent = 'qb:navigate';
let committed = null;

export function readQuery(name) {
  return new URLSearchParams(window.location.search).get(name);
}

export function writeQuery(changes, { push = true } = {}) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value == null || value === '') url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  if (url.href !== window.location.href) window.history[push ? 'pushState' : 'replaceState'](null, '', url);
  committed = window.location.href;
}

// Called by the workspace when back/forward was allowed (or refused, with restore: true).
export function settleHistory(restore = false) {
  if (restore && committed && committed !== window.location.href) {
    window.history.pushState(null, '', committed);
    return;
  }
  committed = window.location.href;
  window.dispatchEvent(new Event(navigateEvent));
}

export function useHistoryNavigation(handler) {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    const run = () => latest.current();
    window.addEventListener(navigateEvent, run);
    return () => window.removeEventListener(navigateEvent, run);
  }, []);
}
