import assert from "node:assert/strict";
import test from "node:test";
import { wordListHtml } from "../lib/live-wordlist.js";

const words = [
  { number: 1, prompt: "<b>apple</b>", answer: "사과\n(과일)", myChoice: "바나나", correct: 1, promptImage: "data:image/png;base64,AAAA" },
  { number: 3, prompt: "peach", answer: "복숭아", myChoice: null, correct: 0, promptImage: "https://example.com/x.png" },
];

test("the word list prints each missed word with the learner's own answer", () => {
  const html = wordListHtml({ title: "과일 & 채소", words, asked: 5, date: new Date("2026-12-08T03:00:00Z") });
  assert.match(html, /<h1>틀린 단어장<\/h1>/);
  assert.match(html, /과일 &amp; 채소/);
  assert.match(html, /2026년 12월 8일/);
  assert.match(html, /<strong>2개<\/strong>5문제 중/);
  assert.match(html, /&lt;b&gt;apple&lt;\/b&gt;/, "card text is escaped");
  assert.match(html, /사과\n\(과일\)/);
  assert.match(html, /<td class="mine">바나나<\/td>/);
  assert.match(html, /응답하지 않음/);
  assert.equal((html.match(/<img /g) ?? []).length, 1, "only embedded pictures, never a remote address");
});

test("the teacher's sheet shows how much of the class got each word", () => {
  const html = wordListHtml({ title: "과일", words, classWide: true, participants: 4, asked: 5 });
  assert.match(html, /<h1>많이 틀린 단어<\/h1>/);
  assert.match(html, /학생 4명이 푼 5문제 중/);
  assert.match(html, /width:25%"><\/span><\/span>25% <small>1\/4명<\/small>/);
  assert.doesNotMatch(html, /내가 고른 답/);
});
