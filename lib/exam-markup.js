// Text markup shared by the exam screens and the exam PDF.
//
//   $…$ / $$…$$     inline / display math (KaTeX)
//   `code`          inline code, ```lang … ``` code block
//   __밑줄__        underline (choice markers like ①__that__ point into a passage)
//   **굵게**        bold
//   ```보기 … ```   a <보기> box, as on Korean national exam papers
//
// parseExamMarkup returns a token tree; each renderer turns it into React or HTML.

export const CHOICE_MARKS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫"];
const boxLabels = new Set(["보기", "box"]);
const pattern = /```([^\n`]*)\n([\s\S]*?)```|\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|`([^`\n]+)`|__(?=\S)([^\n]*?\S)__|\*\*(?=\S)([^\n]*?\S)\*\*/g;

export function parseExamMarkup(value) {
  const text = String(value ?? "");
  const tokens = [];
  let position = 0;
  let trimNextNewline = false;
  const pushText = (part) => {
    if (trimNextNewline && part.startsWith("\n")) part = part.slice(1);
    trimNextNewline = false;
    if (part) tokens.push({ type: "text", value: part });
  };
  // A block (code or <보기> box) owns the line breaks around it, so "text\n```…```\ntext" leaves no blank lines.
  const pushBlock = (token) => {
    const previous = tokens.at(-1);
    if (previous?.type === "text" && previous.value.endsWith("\n")) {
      previous.value = previous.value.slice(0, -1);
      if (!previous.value) tokens.pop();
    }
    tokens.push(token);
    trimNextNewline = true;
  };

  for (const match of text.matchAll(pattern)) {
    pushText(text.slice(position, match.index));
    const [, lang, block, display, inline, code, underline, bold] = match;
    if (block !== undefined) {
      const label = lang.trim();
      if (boxLabels.has(label)) pushBlock({ type: "box", label: "보기", children: parseExamMarkup(block.replace(/\n$/, "")) });
      else pushBlock({ type: "pre", value: block.replace(/\n$/, "") });
    } else if (display !== undefined) tokens.push({ type: "math", value: display, display: true });
    else if (inline !== undefined) tokens.push({ type: "math", value: inline, display: false });
    else if (code !== undefined) tokens.push({ type: "code", value: code });
    else if (underline !== undefined) tokens.push({ type: "underline", children: parseExamMarkup(underline) });
    else if (bold !== undefined) tokens.push({ type: "bold", children: parseExamMarkup(bold) });
    position = match.index + match[0].length;
  }
  pushText(text.slice(position));
  return tokens;
}

// One-line text for lists and previews: "$f(1)$의 __값__은?" reads "f(1)의 값은?".
export function plainExamText(value) {
  const flatten = (tokens) => tokens.map((token) => {
    if (token.type === "box") return " <보기> " + flatten(token.children) + " ";
    if (token.children) return flatten(token.children);
    return token.value;
  }).join("");
  return flatten(parseExamMarkup(value)).replace(/\s+/g, " ").trim();
}

// How many distinct circled numbers (①…⑫) a text marks, used to match a question's choices to its passage.
export function countChoiceMarks(...values) {
  const text = values.join("\n");
  let count = 0;
  while (count < CHOICE_MARKS.length && text.includes(CHOICE_MARKS[count])) count++;
  return count;
}
