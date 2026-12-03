"use client";

import {useRef, useSyncExternalStore} from "react";
import {Download, Share, SquarePlus, X} from "lucide-react";
import {installState, promptInstall, subscribeInstall} from "./installApp.js";

// The sidebar's "앱 설치" button. It shows only where the site can become an app and is not one
// yet: it opens the browser's install window, or on iPhone and iPad explains the share menu.
export default function InstallApp() {
  const state = useSyncExternalStore(subscribeInstall, installState, () => "none");
  const dialog = useRef(null);
  if (state !== "prompt" && state !== "share") return null;
  return <>
    <button type="button" className="qb-sign-out qb-install" aria-haspopup={state === "share" ? "dialog" : undefined}
      onClick={() => state === "share" ? dialog.current?.showModal() : promptInstall()}>
      <Download size={17} aria-hidden="true" /><span>앱 설치</span>
    </button>
    {state === "share" && <dialog ref={dialog} className="qb-keyboard-dialog qb-install-dialog" aria-labelledby="qb-install-title"
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <header>
        <h2 id="qb-install-title">홈 화면에 앱으로 추가</h2>
        <button type="button" className="qb-icon-button" aria-label="닫기" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      <ol>
        <li><span>1</span><p>브라우저의 <b>공유</b> 버튼 <Share size={16} aria-label="(네모에 위쪽 화살표)" />을 눌러요. iPhone은 화면 아래, iPad는 주소창 오른쪽에 있어요.</p></li>
        <li><span>2</span><p>목록을 내려 <b>홈 화면에 추가</b> <SquarePlus size={16} aria-hidden="true" />를 골라요.</p></li>
        <li><span>3</span><p>오른쪽 위 <b>추가</b>를 누르면 홈 화면에 QuestionBank 아이콘이 생겨요.</p></li>
      </ol>
      <p className="qb-hint">아이콘으로 열면 주소창 없이 화면을 넓게 써서 시험을 풀 수 있어요.</p>
      <form method="dialog"><button className="qb-button primary">확인</button></form>
    </dialog>}
  </>;
}
