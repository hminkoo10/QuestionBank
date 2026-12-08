// The exam editor's math palette: formula templates, Greek letters and symbols, and how one is
// put into the text. Inside a formula ($…$) TeX goes in as it is; outside, a template brings its
// own `$` and a letter or symbol is typed as text. Symbols go in as Unicode, so the source stays
// readable; typedMath (exam-math.js) sets those KaTeX lacks as their TeX command.
import { mathAt } from "./exam-markup.js";

// ‹…› marks the part selected after the insert, the one to type over first; text selected
// before the insert takes its place (select x+1, press 제곱근: \sqrt{x+1}).
export const MATH_TEMPLATES = [
  { label: "분수", tex: "\\frac{‹a›}{b}" },
  { label: "거듭제곱", tex: "x^{‹2›}" },
  { label: "아래 첨자", tex: "a_{‹n›}" },
  { label: "제곱근", tex: "\\sqrt{‹x›}" },
  { label: "세제곱근", tex: "\\sqrt[3]{‹x›}" },
  { label: "절댓값", tex: "\\left|‹x›\\right|" },
  { label: "괄호", tex: "\\left(‹x›\\right)" },
  { label: "시그마", tex: "\\sum_{k=1}^{n} ‹a_k›" },
  { label: "극한", tex: "\\lim_{x \\to ‹a›} f(x)" },
  { label: "적분", tex: "\\int_{a}^{b} ‹f(x)›\\,dx" },
  { label: "미분", tex: "\\frac{d‹y›}{dx}" },
  { label: "도함수", tex: "‹f›'(x)" },
  { label: "로그", tex: "\\log_{‹a›} x" },
  { label: "삼각함수", tex: "\\sin ‹x›" },
  { label: "조합", tex: "{}_{‹n›}\\mathrm{C}_{r}" },
  { label: "순열", tex: "{}_{‹n›}\\mathrm{P}_{r}" },
  { label: "수열", tex: "\\{a_{‹n›}\\}" },
  { label: "집합", tex: "\\{ ‹x› \\mid x > 0 \\}" },
  { label: "벡터", tex: "\\vec{‹a›}" },
  { label: "벡터 AB", tex: "\\overrightarrow{‹AB›}" },
  { label: "선분", tex: "\\overline{‹AB›}" },
  { label: "호", tex: "\\overset{\\frown}{‹AB›}" },
  { label: "연립방정식", tex: "\\begin{cases} ‹x+y=1› \\\\ x-y=3 \\end{cases}" },
  { label: "행렬", tex: "\\begin{pmatrix} ‹a› & b \\\\ c & d \\end{pmatrix}" },
];

// [character, name] in groups. The name is the button's tooltip and what a screen reader says.
export const MATH_SYMBOLS = [
  { label: "그리스 문자", symbols: [
    ["α", "알파"], ["β", "베타"], ["γ", "감마"], ["δ", "델타"], ["ε", "엡실론"], ["θ", "세타"], ["λ", "람다"], ["μ", "뮤"],
    ["π", "파이"], ["ρ", "로"], ["σ", "시그마"], ["τ", "타우"], ["φ", "파이(phi)"], ["ω", "오메가"], ["ζ", "제타"], ["η", "에타"],
    ["ν", "뉴"], ["ξ", "크시"], ["χ", "카이"], ["ψ", "프시"],
    ["Γ", "대문자 감마"], ["Δ", "대문자 델타"], ["Θ", "대문자 세타"], ["Λ", "대문자 람다"], ["Π", "대문자 파이"], ["Σ", "대문자 시그마"], ["Φ", "대문자 파이(phi)"], ["Ψ", "대문자 프시"], ["Ω", "대문자 오메가"],
  ] },
  { label: "비교·연산", symbols: [
    ["≤", "작거나 같다"], ["≥", "크거나 같다"], ["≠", "같지 않다"], ["≈", "근삿값"], ["≒", "거의 같다"], ["≡", "합동(항등)"],
    ["±", "플러스 마이너스"], ["∓", "마이너스 플러스"], ["×", "곱하기"], ["÷", "나누기"], ["·", "가운데 점"], ["∘", "합성"],
    ["∞", "무한대"], ["√", "근호"], ["∑", "합(시그마)"], ["∏", "곱"], ["∫", "적분"], ["∂", "편미분"], ["∝", "비례"], ["⋯", "가운데 줄임표"],
  ] },
  { label: "집합·논리", symbols: [
    ["∈", "원소이다"], ["∉", "원소가 아니다"], ["∋", "원소로 갖는다"], ["⊂", "부분집합"], ["⊃", "포함한다"], ["⊆", "부분집합(같을 수 있음)"],
    ["⊄", "부분집합이 아니다"], ["∪", "합집합"], ["∩", "교집합"], ["∅", "공집합"],
    ["ℕ", "자연수 전체"], ["ℤ", "정수 전체"], ["ℚ", "유리수 전체"], ["ℝ", "실수 전체"], ["ℂ", "복소수 전체"],
    ["∀", "모든"], ["∃", "존재한다"], ["¬", "부정"], ["∧", "그리고"], ["∨", "또는"],
    ["→", "화살표"], ["⇒", "이면"], ["⇔", "필요충분"], ["↔", "양쪽 화살표"], ["∴", "그러므로"], ["∵", "왜냐하면"],
  ] },
  { label: "기하·단위", symbols: [
    ["∠", "각"], ["⊥", "수직"], ["∥", "평행"], ["△", "삼각형"], ["□", "사각형"], ["⌒", "호"], ["≅", "합동"], ["∽", "닮음"],
    ["°", "도"], ["′", "분(프라임)"], ["″", "초"], ["℃", "섭씨"],
  ] },
];

// A template's TeX and the part to select, with the ‹…› markers taken out.
function slot(tex) {
  const start = tex.indexOf("‹");
  const end = tex.indexOf("›") - 1;
  return { text: tex.replace(/[‹›]/g, ""), start, end };
}

// What a palette button puts in, for the editor's text edit: the inserted text and the range
// (from the insert's start) to select afterwards. `before`/`after` are the text around the
// selection; whether the caret is inside a formula is read from them.
export function paletteEdit(item, selected, before, after) {
  if (!item.tex) return { insert: item.char, select: [item.char.length, item.char.length] };
  let { text, start, end } = slot(item.tex);
  // With the selection in its place, the caret goes after the whole template.
  const fill = selected.trim();
  if (fill) {
    text = text.slice(0, start) + fill + text.slice(end);
    start = end = text.length;
  }
  if (mathAt(before + selected + after, before.length)) return { insert: text, select: [start, end] };
  const { open, close } = dollars(before, after);
  const insert = open + text + close;
  return { insert, select: fill ? [insert.length, insert.length] : [start + open.length, end + open.length] };
}

// A `$` right before or after would join into `$$`, display math: keep a space between.
const dollars = (before, after) => ({ open: (before.endsWith("$") ? " " : "") + "$", close: "$" + (after.startsWith("$") ? " " : "") });

// `$…$` around the selection, or an empty formula to type into.
export function formulaEdit(selected, before, after) {
  if (mathAt(before + selected + after, before.length)) return { insert: selected, select: [selected.length, selected.length] };
  const { open, close } = dollars(before, after);
  const inner = selected.trim();
  if (inner) {
    const lead = selected.match(/^\s*/)[0];
    const trail = selected.slice(lead.length).match(/\s*$/)[0];
    const insert = lead + open + inner + close + trail;
    return { insert, select: [insert.length, insert.length] };
  }
  return { insert: open + close, select: [open.length, open.length] };
}
