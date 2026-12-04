// How typed card answers are checked, in the browser and on the server alike.
// Small slips are forgiven: letter case, spaces, full-width forms, sentence punctuation
// (. , ! ? quotes · … ~ : ;) and a hyphen inside a word ("well-known" = "well known").
// Signs, slashes and brackets that change a formula's meaning still count.
const softMarks = /[\s!?'"’‘“”·…~:;\u0060]|\.(?!\d)|(?<=\p{L})\.|(?<=\p{L})[-‐‑_](?=\p{L})/gu;
const formula = /[=+*^<>±×÷≤≥≠√∑∫]|\d\s*[-−/]\s*\d|(?<![\p{L}\p{N}])[\p{L}\p{N}]\s*[-−/]\s*[\p{L}\p{N}](?![\p{L}\p{N}])/u;
const brackets = /[()[\]{}]/;
const groupingComma = /(?<=\d),(?=\d{3}(?:\D|$))/g;
const textComma = /(?<!\d),|,(?!\d)/g;

export function answerKey(text) {
  const normalized = String(text ?? '').normalize('NFKC').toLocaleLowerCase();
  if (brackets.test(normalized)) return normalized.replace(/\s/g, '');
  if (formula.test(normalized)) return normalized.replace(/\s/g, '').replace(groupingComma, '');
  return normalized.replace(softMarks, '').replace(groupingComma, '').replace(textComma, '');
}

const koreanPos = '명(?:사)?|동(?:사)?|형(?:용사)?|부(?:사)?|대(?:명사)?|전(?:치사)?|접(?:속사)?|감(?:탄사)?|관(?:형사|사)?|수(?:사)?|조(?:사)?|자동사|타동사|의존명사|보조동사|보조형용사|숙어';
const englishPos = 'v|vt|vi|n|a|adj|adv|pron|prep|conj|interj|det|num|phr';
const bracketLabel = '[\\[［【]\\s*(?:' + koreanPos + '|' + englishPos + ')[.．]?\\s*[\\]］】]';
const dottedLabel = '(?:' + englishPos + ')[.．]';
const label = '(?:' + bracketLabel + '|' + dottedLabel + '(?=\\s|\\p{Script=Hangul}))';
const onlyLabels = new RegExp('^(?:(?:' + bracketLabel + '|' + dottedLabel + ')\\s*)+$', 'iu');
const glossTokens = new RegExp([
  '(?<![^\\s,，;；、])(?<label>' + label + '(?:[ \\t]*' + label + ')*)',
  '(?<bracket>[()[\\]{}（）［］｛｝【】])',
  '(?<separator>[,，;；、\\r\\n]|[ \\t]+(?:\\/|or|또는)[ \\t]+)',
].join('|'), 'giu');
const closingBracket = { '(': ')', '[': ']', '{': '}', '（': '）', '［': '］', '｛': '｝', '【': '】' };

function glosses(text) {
  if (formula.test(text.normalize('NFKC'))) return { parts: [text.trim()], labeled: false };
  const parts = [];
  const stack = [];
  let start = 0;
  let labeled = false;

  function append(end) {
    const part = text.slice(start, end).trim();
    if (part) parts.push(part);
  }

  for (const { 0: token, index, groups } of text.matchAll(glossTokens)) {
    const end = index + token.length;
    if (groups.bracket) {
      if (closingBracket[token]) stack.push(closingBracket[token]);
      else if (stack.at(-1) === token) stack.pop();
      continue;
    }
    if (stack.length) continue;
    if (groups.label) {
      const following = text.slice(end).trimStart();
      if (!/^\p{L}/u.test(following) || onlyLabels.test(following)) continue;
      // A dotted abbreviation inside a plain phrase is treated as text until a label has appeared.
      if (/^[a-z]/i.test(token) && !labeled && text.slice(start, index).trim()) continue;
      labeled = true;
    } else if (/[,，]/.test(token) && /\p{Nd}$/u.test(text.slice(Math.max(0, index - 2), index)) && /^\s*\p{Nd}/u.test(text.slice(end))) {
      continue;
    }
    append(index);
    start = end;
  }
  append(text.length);
  return { parts, labeled };
}

function withoutNote(part) {
  const note = part.match(/(\([^()]*\)|\[[^[\]]*\]|（[^（）]*）|［[^［］]*］)[.!?。！？]*$/u);
  if (!note) return part;
  const before = part.slice(0, note.index);
  const base = before.trimEnd();
  const contents = note[1].slice(1, -1);
  // A lexical qualifier can be left out, but a bracketed expression or function argument stays.
  if (!/^[\p{L}\s,，]+$/u.test(contents) || !/^[\p{L}\s'’\-‐‑]+$/u.test(base)) return part;
  return /\p{Script=Hangul}/u.test(contents) || (before !== base && base.length > 1 && contents.trim().length > 1) ? base : part;
}

export function acceptedAnswers(expected) {
  const text = String(expected ?? '');
  const { parts, labeled } = glosses(text);
  const alternatives = [...parts, ...parts.map(withoutNote)];
  const candidates = labeled ? [...alternatives, text] : [text, ...alternatives];
  return [...new Set(candidates.map(answerKey).filter(Boolean))];
}

// The first of several listed meanings, for exercises built from one answer (letter tiles).
export function firstAnswer(expected) {
  const text = String(expected ?? '');
  return withoutNote(glosses(text).parts[0] ?? text);
}

export function answerMatches(value, expected) {
  const text = String(value ?? '');
  const { parts, labeled } = glosses(text);
  const given = answerKey(labeled && parts.length === 1 ? parts[0] : text);
  if (!given) return false;
  const accepted = new Set(acceptedAnswers(expected));
  return accepted.has(given) || (parts.length > 1 && parts.every((part) => accepted.has(answerKey(part))));
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Finds the card's word in its example sentence, so a study screen can blank it out or mark it.
// A single English word also matches its other forms (study → studies, make → making), and a
// Korean word ending in 다 matches its conjugations (먹다 → 먹었다).
export function exampleParts(example, word) {
  const sentence = String(example ?? '');
  const term = String(word ?? '').trim();
  if (!sentence || !term) return [{ text: sentence, hit: false }];
  let pattern;
  if (/^[a-z][a-z'’]*$/i.test(term)) {
    const stem = term.length > 3 && /[ey]$/i.test(term) ? term.slice(0, -1) : term;
    pattern = new RegExp(`(?<![\\p{L}])${escape(stem)}[\\p{L}'’]*`, 'giu');
  } else if (/^[가-힣]+다$/.test(term) && term.length >= 2) {
    pattern = new RegExp(`${escape(term.slice(0, -1))}[가-힣]*`, 'g');
  } else {
    pattern = new RegExp(escape(term), 'gi');
  }
  const parts = [];
  let last = 0;
  for (const match of sentence.matchAll(pattern)) {
    if (!match[0]) continue;
    if (match.index > last) parts.push({ text: sentence.slice(last, match.index), hit: false });
    parts.push({ text: match[0], hit: true });
    last = match.index + match[0].length;
  }
  if (last < sentence.length) parts.push({ text: sentence.slice(last), hit: false });
  return parts.length ? parts : [{ text: sentence, hit: false }];
}
