import katex from "katex";

// Math in an exam's text is set as on a CSAT paper: even inside a line, a fraction is full size and
// a sum or limit has its bounds above and below (TeX's display style). \textstyle at the start of a
// formula keeps it small. The hidden TeX annotation keeps the formula as written, so the text of the
// page, which saved highlights count in, is the same as before.
const annotation = /(<annotation encoding="application\/x-tex">)[\s\S]*?(<\/annotation>)/;
const escapeTex = (value) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#x27;" })[char]);

// `large`: inline math in display style (the exam sheet); false keeps TeX's text style (a chat line).
export function renderExamMath(value, { display = false, large = true, ...options } = {}) {
  if (display || !large) return katex.renderToString(value, { displayMode: display, trust: false, ...options });
  const html = katex.renderToString("\\displaystyle " + value, { displayMode: false, trust: false, ...options });
  return html.replace(annotation, (_, open, close) => open + escapeTex(value) + close);
}
