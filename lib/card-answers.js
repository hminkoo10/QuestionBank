// How typed card answers are checked, in the browser and on the server alike.
// Small slips are forgiven: letter case, spaces, full-width forms, sentence punctuation
// (. , ! ? quotes · … ~ : ;) and a hyphen inside a word ("well-known" = "well known").
// Signs, slashes and brackets that change a formula's meaning still count.
const softMarks = /[\s.,!?'"`’‘“”·…~:;]|(?<=[\p{L}\p{N}])[-‐‑_](?=[\p{L}\p{N}])/gu;

export function answerKey(text) {
  return String(text ?? '').normalize('NFKC').toLocaleLowerCase().replace(softMarks, '');
}

// A back that lists several meanings ("사과, 능금", "run / sprint", "빠른; 신속한") accepts any one
// of them, and a note in brackets ("사과(과일)") may be left out. Commas between digits ("1,000")
// and slashes without spaces ("-b/2a") are part of the answer, not separators.
const separators = /(?<!\d)[,，](?!\d)|[;、\n]|\s+\/\s+|\s+(?:or|또는)\s+/i;
const notes = /\([^()]*\)|\[[^[\]]*\]|（[^（）]*）/g;

export function acceptedAnswers(expected) {
  const text = String(expected ?? '');
  const bare = text.replace(notes, ' ');
  const candidates = [text, ...text.split(separators)];
  if (/[\p{L}\p{N}]/u.test(bare)) candidates.push(bare, ...bare.split(separators));
  return [...new Set(candidates.map(answerKey).filter(Boolean))];
}

// The first of several listed meanings, for exercises built from one answer (letter tiles).
export function firstAnswer(expected) {
  const text = String(expected ?? '');
  return text.split(separators).map((part) => part.trim()).find(Boolean) ?? text;
}

export function answerMatches(value, expected) {
  const given = answerKey(value);
  if (!given) return false;
  return acceptedAnswers(expected).includes(given);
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
