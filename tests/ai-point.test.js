import assert from "node:assert/strict";
import test from "node:test";
import {foldText, locate, mathText, quoteParts, textLetters} from "../components/aiPoint.js";

// The page as aiPoint reads it: text folded letter by letter, a formula by its TeX.
const page = (...pieces) => pieces.map(piece => typeof piece === "string" ? foldText(piece) : foldText(mathText(piece.tex))).join("");
const found = (text, quote) => {
  const place = locate(text, quote);
  return place && text.slice(place.start, place.end);
};

test("formulas are compared by the letters they show", () => {
  assert.equal(mathText(String.raw`n(A\cap B)=0`), "n(A∩ B)=0");
  assert.equal(mathText(String.raw`\frac{1}{2}x^{2}`), "{1}{2}x^{2}");
  assert.equal(foldText(mathText(String.raw`n(A\cap B)=0`)), foldText("n(A∩B)=0"));
  assert.equal(foldText(mathText(String.raw`\left( \dfrac{1}{2} \right)`)), "12");
  assert.equal(foldText(mathText(String.raw`\overline{AB} \perp \overline{CD}`)), "ab⊥cd");
  assert.equal(foldText(mathText(String.raw`\sin\theta \le 1`)), "sinθ≤1");
  assert.equal(foldText(mathText(String.raw`\begin{cases} x \\ y \end{cases}`)), "xy");
  assert.equal(foldText(mathText(String.raw`\mathbb{R} \text{에서}`)), "r에서");
});

test("folding meets the ways a quote is written", () => {
  assert.equal(foldText("ㄱ, ㉠, ①"), foldText("ㄱ ㉠ 1"));
  assert.equal(foldText("x² ≦ 3"), foldText("x^2 ≤ 3"));
  assert.equal(foldText("“그러나,” 이러한…"), "그러나이러한");
  assert.equal(foldText("ℝ"), "r");
  assert.equal(foldText("x − 1"), foldText("x-1"));
});

test("a quote with a formula finds the whole place, not just the words before it", () => {
  const text = page("두 집합 A, B에 대하여 ", {tex: String.raw`n(A\cap B)=0`}, "이면 A와 B는 서로소이다.");
  assert.equal(found(text, "n(A∩B)=0이면"), "na∩b=0이면");
  assert.equal(found(text, "$n(A\\cap B)=0$이면 A와 B는"), "na∩b=0이면a와b는");
  assert.equal(found(text, "A, B에 대하여 $n(A \\cap B) = 0$"), "ab에대하여na∩b=0");
  const graph = page("함수 ", {tex: String.raw`f(x)=\frac{1}{2}x^2`}, "의 그래프");
  assert.equal(found(graph, "f(x)=1/2x²의 그래프"), "fx=12x2의그래프");
});

test("TeX typed into plain text reads as the formula", () => {
  const letters = [...textLetters(String.raw`$n(A\cap B)=0$이면 \frac{1}{2}, C:\Users`)];
  assert.equal(letters.map(([folded]) => folded).join(""), "na∩b=0이면12cusers");
  assert.deepEqual(letters.find(([folded]) => folded === "∩").slice(1), [4, 8]);
  const text = letters.map(([folded]) => folded).join("");
  assert.equal(found(text, "n(A∩B)=0이면"), "na∩b=0이면");
  assert.equal(found(text, "$n(A \\cap B) = 0$이면"), "na∩b=0이면");
});

test("a quote that is a little off marks all of it", () => {
  const text = page("그러나 이러한 변화는 사회 전반에 걸쳐 나타났다. 다음 문단에서는 다른 이야기를 한다.");
  const place = locate(text, "그러나 이런 변화는 사회 전반에");
  assert.equal(text.slice(place.start, place.end), "그러나이러한변화는사회전반에");
  assert.ok(place.cost > 0);
  // A label the page draws itself ([A], ③) is not on the page as text.
  assert.equal(found(page("이러한 변화는 사회 전반에"), "[A] 이러한 변화는"), "이러한변화는");
});

test("an elided quote marks from its start to its end", () => {
  const text = page("두 집합 A, B에 대하여 n(A∩B)=0이면 A와 B는 서로소이다. 다른 문장.");
  assert.equal(found(text, "두 집합 … 서로소이다"), "두집합ab에대하여na∩b=0이면a와b는서로소이다");
  assert.equal(found(text, "두 집합...서로소이다"), "두집합ab에대하여na∩b=0이면a와b는서로소이다");
  assert.deepEqual(quoteParts("A … B"), []);
});

test("a quote that runs past the page marks the part that is there, and nothing too short", () => {
  const text = page("그러나 이러한 변화는 사회 전반에 걸쳐 나타났다.");
  assert.equal(found(text, "그러나 이러한 변화는 사회 전반에 걸쳐 나타났으며 그 영향은 지금도 이어진다"), "그러나이러한변화는사회전반에걸쳐나타났");
  assert.equal(found(text, "전혀 없는 문장입니다 정말로"), null);
  assert.equal(found(text, "그러나 전혀 다른 문장이 길게 이어집니다"), null);
});

test("a place off screen is passed over for one on screen", () => {
  const text = page("핵심 문장. 다른 글. 핵심 문장.");
  const place = locate(text, "핵심 문장", start => start > 0);
  assert.ok(place.start > 0);
  assert.equal(locate(text, "핵심 문장", () => false), null);
});

test("finding stays quick on a long page", () => {
  const letters = "가나다라마바사아자차카타파하그러나이러한변화는";
  const text = foldText(Array.from({length: 60000}, (_, index) => letters[(index * 7919) % letters.length]).join(""));
  const started = performance.now();
  assert.equal(locate(text, "이 문장은 페이지에 전혀 없는 아주 긴 인용문으로 사십 글자를 넘게 써 본 것입니다"), null);
  assert.ok(performance.now() - started < 1000);
});
