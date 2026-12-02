function findDelimiter(source) {
  let quoted = false;
  for (const char of source) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === '\t') return char;
    if (char === '\n' || char === '\r') break;
  }
  return ',';
}

export function parseCardText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const source = text.replace(/^\uFEFF/, '');
  const delimiter = findDelimiter(source);

  function pushField() {
    row.push(field);
    field = '';
    closed = false;
  }

  function pushRow() {
    pushField();
    if (row.some((item) => item.trim())) rows.push(row);
    row = [];
  }

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        index += 1;
        field += '"';
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        field += char;
      }
    } else if (char === delimiter) {
      pushField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      pushRow();
    } else if (char === '"' && !field && !closed) {
      quoted = true;
    } else if (closed) {
      if (char !== ' ') throw new Error('CSV에서 닫는 따옴표 뒤에 구분 기호가 필요합니다.');
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('CSV의 따옴표를 닫아 주세요.');
  pushRow();
  return rows;
}

const frontHeaders = new Set(['앞면', '단어', '용어', '질문', 'front', 'term', 'word', 'question']);
const backHeaders = new Set(['뒷면', '뜻', '정의', '답', 'back', 'definition', 'meaning', 'answer']);

export function isCardHeader(row) {
  return !!row && frontHeaders.has(row[0]?.trim().toLowerCase()) && backHeaders.has(row[1]?.trim().toLowerCase());
}
