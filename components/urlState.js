'use client';

import { createContext, useContext, useEffect, useRef } from 'react';
import { homeRoute, parseRoute, routePath } from '../lib/routes.js';

// The screen lives in the address bar as a path (lib/routes.js). Each screen change writes it
// with writeRoute, and the browser's back and forward buttons replay it through useHistoryNavigation.
const navigateEvent = 'qb:navigate';
let committed = null;

export function readRoute() {
  return parseRoute(window.location.pathname) ?? { ...homeRoute };
}

// Merges the changes into the current route. Leaving out a tab, or setting it to null, means the exams.
export function writeRoute(changes, { push = true } = {}) {
  const next = { ...readRoute(), ...changes };
  next.tab ??= 'exams';
  const url = new URL(window.location.href);
  url.pathname = routePath(next);
  if (url.href !== window.location.href) window.history[push ? 'pushState' : 'replaceState'](null, '', url);
  committed = window.location.href;
}

// The server draws the first screen from the request's path; the browser reads its own address.
const ServerRoute = createContext(homeRoute);
export const RouteProvider = ServerRoute.Provider;

// The route a screen starts on, for its initial state.
export function useStartingRoute() {
  const serverRoute = useContext(ServerRoute);
  return typeof window === 'undefined' ? serverRoute : readRoute();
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
