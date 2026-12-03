// Installing QuestionBank as an app (a home screen icon that opens without the browser's bars).
//
// Chrome, Edge and Samsung Internet offer the install through a `beforeinstallprompt` event that
// can fire before React starts, so the root layout inlines `installBootScript`, which keeps the
// event on `window` until the app's install button uses it. Safari on iPhone and iPad has no such
// event: there the button explains how to add the site from the share menu.
//
// This module has no React imports so the root layout (a server component) can inline the script.

const changeEvent = 'qb-install-change';

// `register`: whether to register the service worker (app/sw.js/route.js); only built apps do.
export function installBootScript(register) {
  return `(function(){function c(){window.dispatchEvent(new Event(${JSON.stringify(changeEvent)}))}`
    + `window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__qbInstall=e;c()});`
    + `window.addEventListener('appinstalled',function(){window.__qbInstall=null;c()});`
    + (register ? `if('serviceWorker' in navigator)window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})});` : '')
    + `})();`;
}

const standaloneQuery = '(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)';

function appleTouchDevice() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

// 'installed' (opened from the home screen), 'prompt' (the browser can install it now),
// 'share' (iPhone or iPad: add it from the share menu) or 'none'.
export function installState() {
  if (typeof window === 'undefined') return 'none';
  if (window.matchMedia?.(standaloneQuery).matches || navigator.standalone) return 'installed';
  if (window.__qbInstall) return 'prompt';
  return appleTouchDevice() ? 'share' : 'none';
}

export function subscribeInstall(listener) {
  const query = window.matchMedia?.(standaloneQuery);
  window.addEventListener(changeEvent, listener);
  query?.addEventListener?.('change', listener);
  return () => {
    window.removeEventListener(changeEvent, listener);
    query?.removeEventListener?.('change', listener);
  };
}

// Shows the browser's own install window. A saved event can be used once.
export async function promptInstall() {
  const event = window.__qbInstall;
  if (!event) return;
  window.__qbInstall = null;
  try {
    await event.prompt();
    await event.userChoice;
  } catch {}
  window.dispatchEvent(new Event(changeEvent));
}
