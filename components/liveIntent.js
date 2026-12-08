// 내 클래스's live quiz spotlight leads to a card deck: the deck page it opens shows the quiz at once.
let wanted = null;

export function openLiveOn(materialId) {
  wanted = materialId;
}

// Read by the deck page as it first draws; the wish is used once.
export function wantsLive(materialId) {
  return wanted !== null && wanted === materialId;
}

export function clearLiveWish() {
  wanted = null;
}
