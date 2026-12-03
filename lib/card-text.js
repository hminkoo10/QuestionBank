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

const columnNames = {
  front: ['앞면', '단어', '용어', '질문', 'front', 'term', 'word', 'question'],
  back: ['뒷면', '뜻', '의미', '정의', '답', 'back', 'definition', 'meaning', 'answer'],
  pronunciation: ['발음', '읽을 텍스트', '읽을 문구', 'pronunciation', 'reading'],
  frontImage: ['앞면 이미지', 'front image', 'frontimage'],
  backImage: ['뒷면 이미지', 'back image', 'backimage'],
  example: ['예문', '예시', '예문 문장', 'example', 'sentence', 'example sentence'],
};
const columnOf = new Map(Object.entries(columnNames).flatMap(([field, names]) => names.map((name) => [name, field])));
// Without a header the columns are, in order: front, back, pronunciation, front image, back image, example.
const positional = ['front', 'back', 'pronunciation', 'frontImage', 'backImage', 'example'];

// A header row names a front and a back column, in any position.
export function isCardHeader(row) {
  if (!row) return false;
  const fields = row.map((name) => columnOf.get(String(name ?? '').trim().toLowerCase()));
  return fields.includes('front') && fields.includes('back');
}

// Spreadsheet rows as card fields. A header row may name its columns in any order
// (앞면, 뒷면, 예문, 발음 …); without one the columns follow the order above.
export function cardRecords(rows) {
  let fields = positional;
  let body = rows;
  if (isCardHeader(rows[0])) {
    fields = rows[0].map((name) => columnOf.get(String(name).trim().toLowerCase()) ?? null);
    body = rows.slice(1);
  }
  return body.filter((row) => row.some((cell) => String(cell ?? '').trim())).map((row) => {
    const record = { front: '', back: '', pronunciation: '', frontImage: '', backImage: '', example: '' };
    fields.forEach((field, column) => {
      if (field && !record[field]) record[field] = String(row[column] ?? '').trim();
    });
    return record;
  });
}
