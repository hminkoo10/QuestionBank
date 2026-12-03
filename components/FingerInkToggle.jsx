"use client";

import {useSyncExternalStore} from "react";
import {Hand} from "lucide-react";
import {fingerInk, setFingerInk, subscribeFingerInk} from "./touchInk.js";

// Shown on touch screens: whether a finger writes, or only a stylus writes and a finger scrolls.
export default function FingerInkToggle() {
  const writes = useSyncExternalStore(subscribeFingerInk, fingerInk, () => true);
  return <button type="button" className="qb-exam-button qb-exam-note-tool qb-finger-ink" aria-pressed={writes}
    title={writes ? "손가락으로도 써요. 끄면 펜슬로만 쓰고 손가락으로는 화면을 움직여요." : "펜슬로만 써요. 손가락으로는 화면을 움직여요."}
    onClick={() => setFingerInk(!writes)}>
    <Hand size={15} aria-hidden="true" /><span>손가락 필기</span>
  </button>;
}
