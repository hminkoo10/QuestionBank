import assert from "node:assert/strict";
import test from "node:test";
import {GET} from "../app/sw.js/route.js";
import manifest from "../app/manifest.js";
import {installBootScript} from "../components/installApp.js";

// Runs the service worker's script against a stand-in for its global scope.
async function worker(fetchImpl) {
  const response = GET();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/javascript/);
  assert.equal(response.headers.get("service-worker-allowed"), "/");
  const listeners = {};
  const scope = {
    addEventListener: (type, listener) => { listeners[type] = listener; },
    skipWaiting: () => {},
    registration: {},
    clients: {claim: async () => {}},
  };
  new Function("self", "fetch", await response.text())(scope, fetchImpl);
  return async (url, {mode = "navigate", method = "GET"} = {}) => {
    let answer = null;
    listeners.fetch({request: {url, mode, method}, preloadResponse: Promise.resolve(undefined), respondWith: value => { answer = value; }});
    return answer && await answer;
  };
}

test("서비스 워커는 페이지를 서버에서 받고, 오프라인일 때만 안내 화면을 보여 준다", async () => {
  const fetched = [];
  const online = await worker(async request => { fetched.push(request.url); return new Response("page"); });
  assert.equal(await (await online("http://app.test/classes/1")).text(), "page");
  assert.deepEqual(fetched, ["http://app.test/classes/1"]);

  const offline = await worker(async () => { throw new TypeError("Failed to fetch"); });
  const page = await offline("http://app.test/");
  assert.equal(page.status, 503);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(await page.text(), /인터넷에 연결되어 있지 않아요/);
});

test("서비스 워커는 API, 자료 요청, 폼 제출에는 끼어들지 않는다", async () => {
  const handle = await worker(async () => { throw new Error("intercepted"); });
  assert.equal(await handle("http://app.test/api/classes"), null);
  assert.equal(await handle("http://app.test/_next/static/app.js", {mode: "no-cors"}), null);
  assert.equal(await handle("http://app.test/", {method: "POST"}), null);
});

test("앱 설치: 매니페스트는 전체 화면 앱으로 열리고, 서비스 워커는 빌드한 앱에서만 등록한다", () => {
  const app = manifest();
  assert.equal(app.display, "standalone");
  assert.equal(app.start_url, "/");
  assert.equal(app.scope, "/");
  assert.ok(app.icons.some(icon => icon.sizes === "512x512" && icon.purpose === "maskable"));
  assert.ok(app.icons.some(icon => icon.sizes === "192x192"));
  assert.match(installBootScript(true), /serviceWorker\.register\('\/sw\.js'\)/);
  assert.doesNotMatch(installBootScript(false), /serviceWorker/);
  assert.match(installBootScript(false), /beforeinstallprompt/);
});
