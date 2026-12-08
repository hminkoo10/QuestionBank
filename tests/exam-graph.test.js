import assert from "node:assert/strict";
import test from "node:test";
import { compileFormula, graphBlockAt, graphSvg, numberValue, parseGraph } from "../lib/exam-graph.js";
import { renderExamMath, typedMath } from "../lib/exam-math.js";
import { parseExamMarkup, plainExamText } from "../lib/exam-markup.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

test("graph formulas read as written on paper, in text or TeX", () => {
  const cases = [
    ["x^2 - 2x", 3, 3],
    ["2x+1", 2, 5],
    ["x(x-1)", 3, 6],
    ["-x^2", 2, -4],
    ["2^x", 3, 8],
    ["2^-x", 1, .5],
    ["|x - 1|", -2, 3],
    ["x|x|", -2, -4],
    ["√x", 9, 3],
    ["√3x", 2, Math.sqrt(3) * 2],
    ["sqrt(x+1)", 3, 2],
    ["\\frac{1}{x}", 4, .25],
    ["\\dfrac{2x+1}{x-1}", 2, 5],
    ["\\sqrt{x}+1", 4, 3],
    ["sin x", Math.PI / 2, 1],
    ["sin 2x", Math.PI / 4, 1],
    ["sin^2 x + cos^2 x", 1.3, 1],
    ["2sin(πx)", .5, 2],
    ["log_2 x", 8, 3],
    ["log x", 100, 2],
    ["ln x", Math.E, 1],
    ["e^x", 0, 1],
    ["x^(1/3)", -8, -2],
    ["x³ − 3x", 2, 2],
    ["3 \\cdot x", 2, 6],
  ];
  for (const [formula, x, y] of cases) near(compileFormula(formula)(x), y);
  assert.ok(Number.isNaN(compileFormula("sqrt(x)")(-1)));
  near(numberValue("π/2"), Math.PI / 2);
  near(numberValue("-√3"), -Math.sqrt(3));
});

test("graph formulas that cannot be read say why, and nothing runs as code", () => {
  for (const [formula, message] of [
    ["y + 1", /변수는 x만/],
    ["(x+1", /괄호가 닫히지/],
    ["x+1)", /닫는 괄호가 더 많아요/],
    ["2 3", /수와 수 사이/],
    ["x +", /중간에 끝났어요/],
    ["alert(1)", /쓸 수 없어요/],
    ["x; process.exit()", /쓸 수 없어요/],
    ["", /비어 있어요/],
    ["x+".repeat(150), /200자/],
  ]) assert.throws(() => compileFormula(formula), message, formula);
  assert.throws(() => numberValue("2x"), /x를 쓸 수 없어요/);
});

test("a graph's lines become its items, and the lines it cannot read are listed", () => {
  const graph = parseGraph([
    "x: -2 ~ 4",
    "y범위 -3, 5",
    "y = x^2 - 2x, 이름 y=f(x)",
    "y = 2x - 1 (0 ≤ x < 3), 점선, 끝점",
    "x = 1, 점선",
    "점 A(1, -1), 아래",
    "빈점 B(2, 0)",
    "점 P(3, 3), 보조선, x값 a y값 f(a)",
    "선분 A P",
    "직선 (0, 1) (2, 3), 이름 l",
    "원 (0, 0), 2",
    "색칠 x^2-2x, 0, 0 ≤ x ≤ 2",
    "글자 (3, 4) y=g(x)",
    "격자",
    "눈금",
    "너비 360",
    "",
    "# 메모",
    "y = 2x +",
    "점 Q(1)",
    "선분 A Z",
    "그냥 글",
    "y = x, 굵게",
    "x = 1, 보조선",
  ].join("\n"));
  assert.deepEqual(graph.x, [-2, 4]);
  assert.deepEqual(graph.y, [-3, 5]);
  assert.equal(graph.grid, true);
  assert.equal(graph.ticks, true);
  assert.equal(graph.width, 360);
  assert.deepEqual(graph.items.map(item => item.type), ["curve", "curve", "vertical", "point", "point", "point", "segment", "line", "circle", "shade", "text"]);
  const [parabola, line, vertical, a, b, p, segment, through] = graph.items;
  assert.equal(parabola.label, "y=f(x)");
  assert.equal(parabola.domain, null);
  assert.deepEqual(line.domain, { min: 0, minClosed: true, max: 3, maxClosed: false });
  assert.equal(line.dashed, true);
  assert.equal(line.ends, true);
  assert.equal(vertical.dashed, true);
  assert.equal(a.place, "아래");
  assert.equal(b.open, true);
  assert.deepEqual([p.guides, p.xText, p.yText], [true, "a", "f(a)"]);
  assert.deepEqual(segment.ends.map(end => [end.x, end.y]), [[1, -1], [3, 3]]);
  assert.equal(through.label, "l");
  assert.deepEqual(graph.errors.map(error => error.line), [19, 20, 21, 22, 23, 24]);
  assert.match(graph.errors[0].message, /중간에 끝났어요/);
  assert.match(graph.errors[2].message, /점 Z을\(를\) 먼저/);
  assert.match(graph.errors[3].message, /읽지 못한 줄/);
  assert.match(graph.errors[4].message, /'굵게'는 알 수 없는 설정/);
  assert.match(graph.errors[5].message, /'보조선'는 이 줄에는 쓸 수 없어요/);
  // Full-width brackets, commas and ≤ typed as <= are read too.
  assert.deepEqual(parseGraph("점 A（1， 2）\ny = x (0 <= x <= 1)").items.map(item => item.type), ["point", "curve"]);
  // Ranges written backwards are refused.
  assert.match(parseGraph("x: 3 ~ -1").errors[0].message, /작은 수부터/);
});

test("a graph is drawn as one SVG, sized in em, with nothing from the text left unescaped", () => {
  const svg = graphSvg("y = x^2, 이름 <b>&\n점 A(1, 1), 보조선\n색칠 x^2, 0, 0 ≤ x ≤ 1");
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" class="qb-graph" viewBox="0 0 300 [\d.]+"/);
  assert.match(svg, /style="width: 18\.75em; max-width: 100%; height: auto; overflow: visible" role="img" aria-label="그래프"/);
  assert.ok(svg.endsWith("</svg>"));
  assert.ok(!svg.includes("<b>"), "the label's markup is escaped");
  assert.ok(svg.includes("<tspan>&lt;</tspan>") && svg.includes("<tspan>&gt;&amp;</tspan>"), "the label's text is kept");
  // Axes with arrows, x and y in italic; the origin O and point names upright, as printed papers set them.
  assert.match(svg, /<tspan font-style="italic">x<\/tspan><\/text>/);
  assert.match(svg, /text-anchor="end" font-size="13">O<\/text>/);
  assert.match(svg, /font-size="13">A<\/text>/);
  assert.ok(!/<tspan font-style="italic">(O|A)<\/tspan>/.test(svg), "neither O nor the point's name is italic");
  // A name is set as written on paper: x^2 raised and smaller, log_2 lowered, the rest back on the line.
  const named = graphSvg("y = x^2 - 2x, 이름 y=x^2-2x\ny = log_2 x, 이름 y=log_2 x\nx: 0.5 ~ 4");
  assert.match(named, /<tspan font-style="italic">x<\/tspan><tspan dy="-5.2" font-size="9.1"><tspan>2<\/tspan><\/tspan><tspan dy="5.2"><tspan>−2<\/tspan>/);
  assert.match(named, /<tspan>log<\/tspan><tspan dy="3.25" font-size="9.1"><tspan>2<\/tspan><\/tspan><tspan dy="-3.25">/);
  assert.ok(!named.includes("^") && !named.includes("log_"), "no caret or underscore is printed");
  // The shading; the point with its dashed guides.
  assert.match(svg, /fill-opacity="\.16"/);
  assert.match(svg, /stroke-dasharray="3 3"/);
  assert.equal((svg.match(/<circle /g) ?? []).length, 1);
  // A line with no reading draws empty axes; the same text is drawn once.
  assert.match(graphSvg(""), /<svg /);
  assert.equal(graphSvg("y = x^2, 이름 <b>&\n점 A(1, 1), 보조선\n색칠 x^2, 0, 0 ≤ x ≤ 1"), svg);
  // A curve that runs off to infinity is broken at the jump, not joined across it.
  const hyperbola = graphSvg("y = 1/x\nx: -3 ~ 3\ny: -3 ~ 3");
  assert.equal((hyperbola.match(/<path d="M[^"]*" fill="none"/g) ?? []).length, 2);
  // Endpoints: ● for an included end, ○ for one left out.
  const piece = graphSvg("y = x (0 ≤ x < 2), 끝점");
  assert.equal((piece.match(/<circle [^>]*fill="currentColor"/g) ?? []).length, 1);
  assert.equal((piece.match(/<circle [^>]*var\(--qb-graph-paper/g) ?? []).length, 1);
});

test("a graph fence in exam text becomes a graph block, and the editor finds the one the caret is in", () => {
  const text = "다음은 함수의 그래프이다.\n```그래프\ny = x^2\n점 A(1, 1)\n```\n옳은 것은?";
  const tokens = parseExamMarkup(text);
  assert.deepEqual(tokens.map(token => token.type), ["text", "graph", "text"]);
  assert.equal(tokens[1].source, "y = x^2\n점 A(1, 1)");
  assert.equal(plainExamText(text), "다음은 함수의 그래프이다. [그래프] 옳은 것은?");
  assert.deepEqual(parseExamMarkup("```graph\ny = x\n```").map(token => token.type), ["graph"]);

  const caret = text.indexOf("점 A");
  const block = graphBlockAt(text, caret);
  assert.equal(block.source, "y = x^2\n점 A(1, 1)");
  assert.equal(text.slice(block.start, block.end), "```그래프\ny = x^2\n점 A(1, 1)\n```");
  assert.equal(graphBlockAt(text, 3), null);
  assert.equal(graphBlockAt(text, text.length), null);
  assert.deepEqual(graphBlockAt("```그래프\n```", 3), { start: 0, end: 10, source: "" });
});

test("inline math is set in display style, with the TeX kept as written for search and highlights", () => {
  const inline = renderExamMath("f(x)=\\frac{2x+a}{x+1}");
  assert.match(inline, /<span class="katex">/);
  assert.doesNotMatch(inline, /katex-display/);
  assert.match(inline, /<annotation encoding="application\/x-tex">f\(x\)=\\frac\{2x\+a\}\{x\+1\}<\/annotation>/);
  assert.ok(!inline.includes("\\displaystyle"), "the TeX shown and searched is the teacher's");
  assert.ok(inline.includes('displaystyle="true"'), "set in display style");
  // The fraction is set full size, as on the paper, not shrunk into the line.
  assert.match(inline, /mfrac/);
  assert.notEqual(inline, renderExamMath("f(x)=\\frac{2x+a}{x+1}", { large: false }));
  // TeX with markup characters stays escaped in the annotation.
  assert.match(renderExamMath("a<b"), /a&lt;b<\/annotation>/);
  // Display math is untouched, and MathML output (the PDF) keeps the same rule.
  assert.match(renderExamMath("x^2", { display: true }), /katex-display/);
  assert.match(renderExamMath("\\sum_{k=1}^{n} k", { output: "mathml" }), /<annotation encoding="application\/x-tex">\\sum_\{k=1\}\^\{n\} k<\/annotation>/);
  assert.match(renderExamMath("\\sum_{k=1}^{n} k", { output: "mathml" }), /displaystyle="true"/);
});

test("KaTeX displays copied Unicode subscripts together but keeps the source as written", () => {
  const source = "C₆H₁\u200B₂ O₆";
  const compact = "C₆H₁₂O₆";
  const removeAnnotation = (html) => html.replace(/<annotation encoding="application\/x-tex">[\s\S]*?<\/annotation>/, "");
  for (const options of [{}, { large: false }, { display: true }, { display: true, output: "mathml" }, { output: "html" }]) {
    const html = renderExamMath(source, options);
    assert.equal(removeAnnotation(html), removeAnnotation(renderExamMath(compact, options)));
    if (options.output !== "html") {
      assert.ok(html.includes(`<annotation encoding="application/x-tex">${source}</annotation>`));
      assert.match(html, /<msub><mi>H<\/mi><mn>12<\/mn><\/msub>/);
    }
  }

  const text = renderExamMath(`\\text{${source}}`, { output: "mathml", strict: "ignore" });
  assert.ok(text.includes(`<mtext>${compact}</mtext>`));
  assert.ok(text.includes(`<annotation encoding="application/x-tex">\\text{${source}}</annotation>`));
});

test("KaTeX fallbacks display escaped original TeX for an invalid copied formula", () => {
  const source = "\\frac{H₁ ₂ <x> &";
  for (const options of [{}, { large: false }, { display: true, output: "mathml" }, { output: "html" }]) {
    assert.throws(() => renderExamMath(source, options), /KaTeX parse error/);
    const html = renderExamMath(source, { ...options, throwOnError: false });
    assert.match(html, /^<span class="katex-error"[^>]*>\\frac\{H₁ ₂ &lt;x&gt; &amp;<\/span>$/);
  }
});

test("graph names are never cut off: one past the edge widens the picture, and text may overflow it", () => {
  const viewOf = (svg) => svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)" width/).slice(1).map(Number);
  // A long name set to the right of a point at the edge, and text placed on the top corner.
  const svg = graphSvg("x: 0 ~ 4\ny: 0 ~ 4\n글자 (4, 2) 오른쪽 끝\n글자 (0, 4) 넓이가 가장 큰 곳\n글자 (2, 4.6) 위\n글자 (2, -0.5) 아래");
  const [x, y, width, height] = viewOf(svg);
  assert.ok(x < -40 && y < 0 && width + x > 300 && height + y > 302, `the picture took in all four: ${[x, y, width, height]}`);
  assert.match(svg, new RegExp(`width="${width}" height="${height}" style="width: ${Math.round(width / 16 * 100) / 100}em;`));
  assert.match(svg, /overflow: visible/);
  // An ordinary graph keeps its size, so the ink students drew over it stays in place.
  const [x0, y0, plain] = viewOf(graphSvg("y = x^2 - 2x, 이름 y=f(x)\n점 A(1, -1)"));
  assert.deepEqual([x0, y0, plain], [0, 0, 300]);
});

test("symbols typed straight into a formula are set as TeX sets them", () => {
  assert.equal(typedMath("x∈ℝ, n∈ℕ"), "x∈\\mathbb{R}, n∈\\mathbb{N}");
  assert.equal(typedMath("√2+√x+√(x+1)+∛8+√{a+b}"), "\\sqrt{2}+\\sqrt{x}+\\sqrt{x+1}+\\sqrt[3]{8}+\\sqrt{a+b}");
  assert.equal(typedMath("√\\pi + √\\frac{1}{2}"), "\\sqrt{\\pi} + √\\frac{1}{2}", "a sign whose operand is unclear stays as typed");
  assert.equal(typedMath("\\text{ℝ의 원소 √2} + ℝ"), "\\text{ℝ의 원소 √2} + \\mathbb{R}");
  const html = renderExamMath("x∈ℝ, √2", { output: "mathml", strict: "ignore" });
  assert.match(html, /<mi mathvariant="double-struck">R<\/mi>/);
  assert.match(html, /<msqrt><mn>2<\/mn><\/msqrt>/);
  assert.match(html, /<annotation encoding="application\/x-tex">x∈ℝ, √2<\/annotation>/, "the source stays as typed");
});
