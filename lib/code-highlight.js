// Code blocks set like a code editor, shared by the exam screens and the exam PDF.
//
//   ```python            Python code, the tab reads "Python"
//   ```python main.py    the tab reads "main.py"; a bare file name (```main.c) picks the language too
//   ```출력 / ```입력    a terminal window for a program's output or input
//   ```                  no language: a plain box, as before (also used outside programming)
//
// codeLines returns highlighted HTML one line at a time, so each line can carry its line number;
// joined with "\n", the lines' text is the code exactly as written.

import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";

// [id, name on the tab, grammar, other names a fence may use, file extensions]
const languageTable = [
  ["python", "Python", python, "py python3 py3", "py pyw"],
  ["c", "C", c, "", "c h"],
  ["cpp", "C++", cpp, "c++ cc cxx", "cpp cc cxx hpp hh"],
  ["java", "Java", java, "", "java"],
  ["javascript", "JavaScript", javascript, "js node jsx", "js mjs cjs jsx"],
  ["typescript", "TypeScript", typescript, "ts tsx", "ts tsx"],
  ["csharp", "C#", csharp, "cs c#", "cs"],
  ["kotlin", "Kotlin", kotlin, "kt", "kt kts"],
  ["swift", "Swift", swift, "", "swift"],
  ["go", "Go", go, "golang", "go"],
  ["rust", "Rust", rust, "rs", "rs"],
  ["sql", "SQL", sql, "sqlite mysql", "sql"],
  ["bash", "Shell", bash, "sh shell zsh", "sh bash"],
  ["html", "HTML", xml, "htm", "html htm"],
  ["xml", "XML", xml, "svg", "xml svg"],
  ["css", "CSS", css, "", "css"],
  ["json", "JSON", json, "", "json"],
  ["ruby", "Ruby", ruby, "rb", "rb"],
  ["php", "PHP", php, "", "php"],
  ["r", "R", r, "", "r"],
  ["text", "Text", null, "txt plain plaintext", "txt"],
];

const grammarNames = new Map();
const byName = new Map();
const byExtension = new Map();
for (const [id, name, grammar, aliases, extensions] of languageTable) {
  if (grammar) {
    const grammarId = grammar === xml ? "xml" : id;
    if (!grammarNames.has(grammar)) {
      hljs.registerLanguage(grammarId, grammar);
      grammarNames.set(grammar, grammarId);
    }
  }
  const entry = { id, name, grammar: grammar ? grammarNames.get(grammar) : null };
  for (const key of [id, ...aliases.split(" ").filter(Boolean)]) byName.set(key, entry);
  for (const extension of extensions.split(" ").filter(Boolean)) byExtension.set(extension, entry);
}

// Languages offered in the editor's code menu, in the order a Korean school meets them.
export const CODE_LANGUAGES = languageTable.map(([id, name]) => ({ id, name }));

const terminals = new Map([
  ["출력", "출력"], ["output", "출력"], ["입력", "입력"], ["input", "입력"],
  ["터미널", "터미널"], ["terminal", "터미널"], ["console", "터미널"],
]);

// What a fence's info string asks for: { kind: "plain" | "editor" | "terminal", label, language?, languageName? }.
export function codeBlockInfo(info) {
  const words = String(info ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { kind: "plain" };
  const [first, ...rest] = words;
  const key = first.toLowerCase();
  const title = rest.join(" ");
  if (terminals.has(key)) return { kind: "terminal", label: title || terminals.get(key) };
  let entry = byName.get(key);
  let label = title;
  if (!entry) {
    const extension = /\.([a-z0-9+#]+)$/i.exec(first)?.[1]?.toLowerCase();
    entry = extension ? byExtension.get(extension) : undefined;
    if (entry) label = words.join(" ");
  }
  if (!entry) return { kind: "editor", label: words.join(" "), language: null, languageName: null };
  return { kind: "editor", label: label || entry.name, language: entry.id, languageName: label ? entry.name : null };
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#x27;" })[char]);
}

// Keywords that steer the flow (if, for, return, import …) take their own colour, as in VS Code.
const controlWords = new Set(("if elif else for while do switch case default break continue return import from as "
  + "try except catch finally raise throw throws with yield await pass goto match package export").split(" "));
const keywordSpan = /<span class="hljs-keyword">([A-Za-z]+)<\/span>/g;

// Highlighted HTML split at line breaks: a span left open at the end of a line is closed there and
// opened again on the next, so every line stands on its own.
export function codeLines(value, language) {
  const text = String(value ?? "");
  const grammar = language ? byName.get(language)?.grammar : null;
  let html = grammar ? hljs.highlight(text, { language: grammar, ignoreIllegals: true }).value : escapeHtml(text);
  html = html.replace(keywordSpan, (span, word) => controlWords.has(word) ? `<span class="hljs-keyword hljs-control">${word}</span>` : span);
  const lines = [];
  const open = [];
  let line = "";
  for (const part of html.split(/(<span[^>]*>|<\/span>|\n)/)) {
    if (!part) continue;
    if (part === "\n") {
      lines.push(line + "</span>".repeat(open.length));
      line = open.join("");
    } else if (part.startsWith("<span")) {
      open.push(part);
      line += part;
    } else if (part === "</span>") {
      open.pop();
      line += part;
    } else line += part;
  }
  lines.push(line);
  return lines;
}
