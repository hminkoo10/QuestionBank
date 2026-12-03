// The service worker that lets QuestionBank run as an installed app. It steps in only when a page
// cannot load because the device is offline, and shows a page that says so and reopens by itself
// once the connection is back. Every other request goes to the server as before, so nothing a
// person sees is ever an old copy, and no class or exam data is kept on the device.

const offlinePage = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#ffffff">
<title>연결 끊김 · QuestionBank</title>
<style>
  :root { color-scheme: light; font-family: system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }
  body { min-height: 100svh; margin: 0; display: grid; place-items: center; padding: 24px; background: #f6f5f3; color: #1d2430; }
  main { max-width: 360px; text-align: center; }
  svg { width: 72px; height: 72px; }
  h1 { margin: 18px 0 8px; font-size: 21px; letter-spacing: -.01em; }
  p { margin: 0 0 22px; color: #5d6674; line-height: 1.6; word-break: keep-all; }
  button { min-height: 46px; padding: 0 22px; border: 0; border-radius: 10px; background: #274b83; color: #fff; font: inherit; font-weight: 700; }
  button:focus-visible { outline: 3px solid #a9bfe0; outline-offset: 2px; }
</style>
</head>
<body>
<main>
  <svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#274b83"/><path d="M100 178 V370 C162 360 220 366 256 392 C292 366 350 360 412 370 V178 Z" fill="#a9bfe0"/><path d="M248 182 C214 158 160 150 114 160 V352 C160 344 214 350 248 374 Z" fill="#fff"/><path d="M264 182 C298 158 352 150 398 160 V352 C352 344 298 350 264 374 Z" fill="#fff"/><path d="M292 266 L320 296 L368 230" fill="none" stroke="#f2b544" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/></svg>
  <h1>인터넷에 연결되어 있지 않아요</h1>
  <p>와이파이나 데이터 연결을 확인해 주세요. 다시 연결되면 이 화면이 저절로 열려요.</p>
  <button type="button" onclick="location.reload()">다시 시도</button>
</main>
<script>addEventListener("online", function () { location.reload(); });</script>
</body>
</html>`;

const script = `"use strict";
const offlinePage = ${JSON.stringify(offlinePage)};

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    // Pages start loading while the worker wakes up, so it adds no wait of its own.
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET") return;
  if (new URL(request.url).pathname.startsWith("/api/")) return;
  event.respondWith((async () => {
    try {
      const preloaded = await event.preloadResponse;
      if (preloaded) return preloaded;
      return await fetch(request);
    } catch {
      return new Response(offlinePage, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    }
  })());
});
`;

export function GET() {
  return new Response(script, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/',
    },
  });
}
