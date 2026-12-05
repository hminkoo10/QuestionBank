import katex from "katex";
import { compactMathSubscripts } from "./exam-markup.js";

// Math in an exam's text is set as on a CSAT paper: even inside a line, a fraction is full size and
// a sum or limit has its bounds above and below (TeX's display style). \textstyle at the start of a
// formula keeps it small. The hidden TeX annotation keeps the formula as written, so the text of the
// page, which saved highlights count in, is the same as before.
const annotation = /(<annotation encoding="application\/x-tex">)[\s\S]*?(<\/annotation>)/;
const errorBody = /^(<span class="katex-error"[^>]*>)[\s\S]*(<\/span>)$/;
const escapeTex = (value) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#x27;" })[char]);

// `large`: inline math in display style (the exam sheet); false keeps TeX's text style (a chat line).
export function renderExamMath(value, { display = false, large = true, ...options } = {}) {
  const compact = compactMathSubscripts(value);
  const expression = display || !large ? compact : "\\displaystyle " + compact;
  const html = katex.renderToString(expression, { displayMode: display, trust: false, ...options });
  if (expression === value) return html;
  // Copying, highlights and invalid input keep the teacher's source, even when KaTeX saw a normalized formula.
  const source = html.startsWith('<span class="katex-error"') ? errorBody : annotation;
  return html.replace(source, (_, open, close) => open + escapeTex(value) + close);
}
