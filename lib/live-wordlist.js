// 틀린 단어장: the words missed in a live quiz, laid out to print on A4. The dashed line between a
// word and its meaning is where the sheet folds, to hide the meanings while going over the words.

const imagePattern = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
}

function day(date) {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" }).format(date);
}

const percent = (part, whole) => whole ? Math.round((part / whole) * 100) : 0;

// `words` come from the finished room's review: { number, prompt, answer, promptImage, correct,
// myChoice }. `classWide` is the teacher's sheet of what the class missed, with each word's 정답률.
export function wordListHtml({ title, words, classWide = false, participants = 0, asked = words.length, date = new Date() }) {
  const rows = words.map((word, index) => {
    const image = imagePattern.test(word.promptImage ?? "") ? `<img src="${word.promptImage}" alt="">` : "";
    const last = classWide
      ? `<td class="rate"><span class="bar"><span style="width:${percent(word.correct, participants)}%"></span></span>${percent(word.correct, participants)}% <small>${word.correct}/${participants}명</small></td>`
      : `<td class="mine">${word.myChoice ? escapeText(word.myChoice) : "<em>응답하지 않음</em>"}</td>`;
    return `<tr><td class="no">${index + 1}</td><td class="word">${image}${escapeText(word.prompt)}</td>` +
      `<td class="mean">${escapeText(word.answer)}</td>${last}<td class="check"><i></i><i></i><i></i></td></tr>`;
  }).join("");
  const heading = classWide ? "많이 틀린 단어" : "틀린 단어장";
  const summary = classWide
    ? `<strong>${words.length}개</strong>학생 ${participants}명이 푼 ${asked}문제 중`
    : `<strong>${words.length}개</strong>${asked}문제 중 틀리거나 놓친 단어`;
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>${escapeText(title)} ${heading}</title><style>
@page { size: A4; margin: 15mm 14mm 16mm;
  @bottom-center { content: counter(page) " / " counter(pages); font: 8pt "Noto Sans CJK KR", sans-serif; color: #8a8f98; } }
* { box-sizing: border-box; }
html { font-family: "Noto Sans CJK KR", sans-serif; font-size: 10.5pt; color: #1d2230; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 8mm; padding-bottom: 4mm; border-bottom: 2.2pt solid #1d2230; }
.kicker { margin: 0; color: #c2410c; font-size: 8.5pt; font-weight: 700; letter-spacing: .12em; }
h1 { margin: 1mm 0 0; font-size: 23pt; letter-spacing: -.02em; line-height: 1.15; }
.deck { margin: 1.5mm 0 0; color: #4b5260; font-size: 11pt; }
.meta { flex: none; text-align: right; color: #4b5260; font-size: 8.5pt; line-height: 1.5; }
.meta strong { display: block; color: #c2410c; font-size: 20pt; line-height: 1.1; }
.tip { margin: 3mm 0 2mm; color: #6b7280; font-size: 8.5pt; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
thead { display: table-header-group; }
th { padding: 2mm 3mm; border-bottom: 1pt solid #1d2230; color: #6b7280; font-size: 8pt; font-weight: 700; text-align: left; white-space: nowrap; }
tr { break-inside: avoid; }
td { padding: 3.2mm 3mm; border-bottom: .6pt solid #dcdfe5; vertical-align: top; white-space: pre-wrap; word-break: keep-all; overflow-wrap: anywhere; line-height: 1.45; }
.no { width: 13mm; color: #9aa0ab; font-size: 8.5pt; font-weight: 700; }
th.word, td.word { width: 31%; border-right: 1pt dashed #b3b8c2; }
td.word { font-size: 12.5pt; font-weight: 700; }
td.mean { font-size: 11pt; }
th.last { width: 23%; }
td.mine { color: #b42318; font-size: 9pt; }
td.mine em { color: #9aa0ab; font-style: normal; }
td.rate { font-size: 9.5pt; font-weight: 700; }
td.rate small { color: #8a8f98; font-size: 7.5pt; font-weight: 400; }
.bar { display: block; height: 1.6mm; margin: 1.2mm 0 1.4mm; border-radius: 1mm; background: #f1e3da; overflow: hidden; }
.bar span { display: block; height: 100%; background: #c2410c; }
.check { width: 21mm; white-space: nowrap; }
.check i { display: inline-block; width: 3.8mm; height: 3.8mm; margin: .6mm 1.2mm 0 0; border: .8pt solid #a2a8b3; border-radius: 1mm; }
img { display: block; max-width: 100%; max-height: 22mm; margin-bottom: 1.5mm; border-radius: 1mm; object-fit: contain; }
</style></head><body>
<header><div><p class="kicker">라이브 퀴즈 · ${escapeText(day(date))}</p><h1>${heading}</h1><p class="deck">${escapeText(title)}</p></div>
<div class="meta">${summary}</div></header>
<p class="tip">가운데 점선을 따라 접으면 뜻을 가리고 외울 수 있어요. 외운 횟수만큼 오른쪽 칸에 표시해 보세요.</p>
<table><thead><tr><th class="no">번호</th><th class="word">단어</th><th>뜻</th><th class="last">${classWide ? "정답률" : "내가 고른 답"}</th><th class="check">복습</th></tr></thead>
<tbody>${rows}</tbody></table>
</body></html>`;
}
