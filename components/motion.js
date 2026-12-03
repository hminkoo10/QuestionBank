// How much the interface moves. The account setting overrides the device's "reduce motion"
// option; the resolved value lives on <html data-motion="full|reduce"> so CSS and scripts agree.
//
// This module has no React imports so the root layout (a server component) can inline the
// boot script that sets the attribute before the first paint.

export const MOTION_STORAGE_KEY = 'qb-motion';
const reduceQuery = '(prefers-reduced-motion: reduce)';

export const MOTION_CHOICES = [
  ['system', '기기 설정 따르기', '기기에서 애니메이션 효과를 끄면 이 사이트도 움직임을 줄입니다.'],
  ['full', '항상 켜기', '카드 뒤집기, 넘기기, 화면 전환 애니메이션을 모두 보여 줍니다.'],
  ['reduce', '줄이기', '움직임 대신 짧게 나타나고 사라지는 효과만 씁니다.'],
];

export function readMotionPreference() {
  try {
    const value = window.localStorage.getItem(MOTION_STORAGE_KEY);
    return value === 'full' || value === 'reduce' ? value : 'system';
  } catch {
    return 'system';
  }
}

function resolve(preference) {
  if (preference === 'full' || preference === 'reduce') return preference;
  return window.matchMedia?.(reduceQuery).matches ? 'reduce' : 'full';
}

// True when motion should stay small: the setting says so, or it follows a device that asks for it.
export function reducedMotion() {
  if (typeof document === 'undefined') return false;
  const value = document.documentElement.dataset.motion;
  return value ? value === 'reduce' : Boolean(window.matchMedia?.(reduceQuery).matches);
}

export function saveMotionPreference(preference) {
  try {
    if (preference === 'system') window.localStorage.removeItem(MOTION_STORAGE_KEY);
    else window.localStorage.setItem(MOTION_STORAGE_KEY, preference);
  } catch {
    // Without storage the choice still applies until the page reloads.
  }
  document.documentElement.dataset.motion = resolve(preference);
  window.dispatchEvent(new CustomEvent('qb-motion-change', { detail: preference }));
}

// Runs inline in <head>: applies the saved choice before anything paints, and follows the
// device setting or another tab's choice while the page stays open.
export const motionBootScript = `(function(){var d=document.documentElement,k=${JSON.stringify(MOTION_STORAGE_KEY)},q=window.matchMedia&&window.matchMedia(${JSON.stringify(reduceQuery)});function a(){var p=null;try{p=localStorage.getItem(k)}catch(e){}d.setAttribute('data-motion',p==='full'||p==='reduce'?p:q&&q.matches?'reduce':'full')}a();if(q&&q.addEventListener)q.addEventListener('change',a);window.addEventListener('storage',function(e){if(e.key===k){a();window.dispatchEvent(new CustomEvent('qb-motion-change'))}})})();`;
