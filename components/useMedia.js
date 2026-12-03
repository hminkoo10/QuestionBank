"use client";

import {useCallback, useSyncExternalStore} from "react";

// Whether a CSS media query matches now, kept current as it changes (a tablet turning, say).
export function useMedia(query, serverValue = false) {
  const subscribe = useCallback(listener => {
    const list = window.matchMedia(query);
    list.addEventListener("change", listener);
    return () => list.removeEventListener("change", listener);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => serverValue);
}

// The page in full screen, where the browser allows it (Android, iPad; not iPhone).
function fullscreenElement() {
  return document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
}

function subscribeFullscreen(listener) {
  document.addEventListener("fullscreenchange", listener);
  document.addEventListener("webkitfullscreenchange", listener);
  return () => {
    document.removeEventListener("fullscreenchange", listener);
    document.removeEventListener("webkitfullscreenchange", listener);
  };
}

export function useFullscreen() {
  const active = useSyncExternalStore(subscribeFullscreen, () => Boolean(fullscreenElement()), () => false);
  const supported = useSyncExternalStore(subscribeFullscreen,
    () => Boolean(document.fullscreenEnabled ?? document.webkitFullscreenEnabled), () => false);
  const toggle = useCallback(async () => {
    try {
      if (fullscreenElement()) await (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
      else {
        const root = document.documentElement;
        await (root.requestFullscreen ?? root.webkitRequestFullscreen).call(root, {navigationUI: "hide"});
      }
    } catch {
      // The browser said no (no user gesture, or not allowed here); the page stays as it was.
    }
  }, []);
  return {active, supported, toggle};
}
