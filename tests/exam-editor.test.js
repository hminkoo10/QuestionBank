import assert from "node:assert/strict";
import test from "node:test";
import katex from "katex";
import { mathAt, plainExamText, readableTex } from "../lib/exam-markup.js";
import { formulaProblems, renderExamMath, typedMath } from "../lib/exam-math.js";
import { MATH_SYMBOLS, MATH_TEMPLATES, formulaEdit, paletteEdit } from "../lib/math-palette.js";

// "|" marks the caret.
const caretIn = (marked) => {
  const at = marked.indexOf("|");
  return mathAt(marked.slice(0, at) + marked.slice(at + 1), at);
};
// The text after an edit at the marked selection ([…] or a caret |), with the new selection marked.
function edited(marked, edit) {
  const caret = marked.indexOf("|");
  const [start, end] = caret >= 0 ? [caret, caret] : [marked.indexOf("["), marked.indexOf("]") - 1];
  const text = marked.replace(/[|[\]]/g, "");
  const { insert, select } = edit(text.slice(start, end), text.slice(0, start), text.slice(end));
  const result = text.slice(0, start) + insert + text.slice(end);
  const [from, to] = [start + select[0], start + select[1]];
  return from === to ? result.slice(0, from) + "|" + result.slice(from) : result.slice(0, from) + "[" + result.slice(from, to) + "]" + result.slice(to);
}

test("the editor knows when the caret is inside a formula", () => {
  assert.equal(caretIn("값 $x|+1$ 이다"), true);
  assert.equal(caretIn("값 |$x$"), false);
  assert.equal(caretIn("값 $x$|"), false);
  assert.equal(caretIn("$$\\frac{a}{|b}$$"), true);
  assert.equal(caretIn("__밑줄 $x|$__"), true, "inside an underline");
  assert.equal(caretIn("```보기\nㄱ. $a|$\n```"), true, "inside a <보기> box");
  assert.equal(caretIn("```보기\nㄱ. |$a$\n```"), false);
  assert.equal(caretIn("가격 $x + |"), true, "a formula still being typed");
  assert.equal(caretIn("$x$\n다음 줄 |"), false);
  assert.equal(caretIn("`$|x$`"), false, "code is not math");
});

test("math palette templates bring their own $ outside a formula and select what to type", () => {
  const fraction = MATH_TEMPLATES.find((template) => template.label === "분수");
  const root = MATH_TEMPLATES.find((template) => template.label === "제곱근");
  const sum = MATH_TEMPLATES.find((template) => template.label === "시그마");
  assert.equal(edited("값은 |", (...args) => paletteEdit(fraction, ...args)), "값은 $\\frac{[a]}{b}$");
  assert.equal(edited("$x+|$", (...args) => paletteEdit(root, ...args)), "$x+\\sqrt{[x]}$", "no second $ inside a formula");
  assert.equal(edited("$[x+1]$", (...args) => paletteEdit(root, ...args)), "$\\sqrt{x+1}|$", "the selection goes into the template");
  assert.equal(edited("[x+1]", (...args) => paletteEdit(root, ...args)), "$\\sqrt{x+1}$|");
  assert.equal(edited("$x$|", (...args) => paletteEdit(sum, ...args)), "$x$ $\\sum_{k=1}^{n} [a_k]$", "a $ next to a $ would make $$");
  assert.equal(edited("각 |", (...args) => paletteEdit({ char: "α" }, ...args)), "각 α|");
  assert.equal(edited("$|$", (...args) => paletteEdit({ char: "≤" }, ...args)), "$≤|$");

  assert.equal(edited("값 [x^2] 이다", formulaEdit), "값 $x^2$| 이다");
  assert.equal(edited("값 [ x^2 ]이다", formulaEdit), "값  $x^2$ |이다", "spaces stay outside the $");
  assert.equal(edited("값 |", formulaEdit), "값 $|$");
  assert.equal(edited("$a$|", formulaEdit), "$a$ $|$");
});

test("every palette symbol and template sets cleanly in a formula", () => {
  const strict = (tex) => katex.renderToString(typedMath(tex), { throwOnError: true, strict: "error" });
  for (const group of MATH_SYMBOLS) {
    for (const [char, name] of group.symbols) {
      assert.ok(name, `${char} has a name for its tooltip`);
      if (char === "√") continue; // a radical waits for what it takes (√2)
      assert.doesNotThrow(() => strict(`x${char}y`), `${char} (${name})`);
    }
  }
  for (const template of MATH_TEMPLATES) {
    const { insert } = paletteEdit(template, "", "", "");
    assert.match(insert, /^\$[^$]+\$$/);
    assert.doesNotThrow(() => strict(insert.slice(1, -1)), template.label);
  }
  // Symbols KaTeX has no Unicode input for are set as their commands; the source keeps what was typed.
  assert.equal(typedMath("AB⊥CD, l∥m, △ABC, f′(x), 25℃, A∩B=∅"), "AB\\perp CD, l\\parallel m, \\triangle ABC, f'(x), 25{}^{\\circ}\\mathrm{C}, A∩B=\\emptyset ");
  assert.match(renderExamMath("AB⊥CD"), /<annotation encoding="application\/x-tex">AB⊥CD<\/annotation>/);
});

test("the preview names formulas that do not read and a $ without its pair", () => {
  assert.deepEqual(formulaProblems("값 $\\frac{1}{2}$ 이다", "$x^2$"), { broken: [], unpaired: false });
  assert.deepEqual(formulaProblems("값 $\\frac{1}{$ 이다", "__$\\sqrt{$__"), { broken: ["\\frac{1}{", "\\sqrt{"], unpaired: false });
  assert.deepEqual(formulaProblems("가격 $x+1 이다"), { broken: [], unpaired: true });
  assert.deepEqual(formulaProblems("", undefined, "```python\nprint('$')\n```"), { broken: [], unpaired: false }, "code may hold a $");
});

test("question lists read formulas as plain text", () => {
  assert.equal(readableTex("\\frac{\\left|x+1\\right|}{2}\\sqrt{2}"), "|x+1|/2√2");
  assert.equal(readableTex("\\lim_{x \\to 0} \\frac{\\sin x}{x}"), "lim_x → 0 (sin x)/x");
  assert.equal(readableTex("{}_{n}\\mathrm{C}_{r}"), "nCr");
  assert.equal(readableTex("\\alpha \\le \\beta"), "α ≤ β");
  assert.equal(readableTex("\\{ x \\mid x > 0 \\}"), "{ x | x > 0 }");
  assert.equal(readableTex("\\left(\\frac{1}{2}\\right)^n"), "(1/2)^n");
  assert.equal(readableTex("\\mathbb{R}"), "ℝ");
  assert.equal(plainExamText("함수 $f(x)=\\frac{x+1}{x-1}$에 대하여 $f(2)$의 값은?"), "함수 f(x)=(x+1)/(x-1)에 대하여 f(2)의 값은?");
});
