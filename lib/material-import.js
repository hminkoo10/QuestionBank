import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';
import { HttpError } from './db.js';

const MAX_WORKBOOK_SIZE = 2 * 1024 * 1024;
const MAX_UNPACKED_SIZE = 12 * 1024 * 1024;
const inflate = promisify(inflateRaw);

function findDelimiter(source) {
  let quoted = false;
  for (const char of source) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === '\t' || char === ',') return char;
    if (char === '\n' || char === '\r') break;
  }
  return ',';
}

export function parseCsv(text) {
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
      if (char !== ' ') throw new HttpError(400, 'CSV에서 닫는 따옴표 뒤에 구분 기호가 필요합니다.');
    } else {
      field += char;
    }
  }
  if (quoted) throw new HttpError(400, 'CSV의 따옴표를 닫아 주세요.');
  pushRow();
  return rows;
}

function checkXml(buffer, fail) {
  const xml = buffer.toString('utf8');
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw fail();
  if (!/<(?:[\w.-]+:)?worksheet(?:\s|>)/.test(xml)) return;
  const references = xml.matchAll(/<(?:[\w.-]+:)?(?:c|dimension)(?:\s+[^>]*?)?\s+(?:r|ref)\s*=\s*(?:"([^"]*)"|'([^']*)')/g);
  for (const match of references) {
    for (const coordinate of (match[1] ?? match[2]).split(':')) {
      const cell = /^([A-Z]{1,2})([1-9]\d{0,3})$/.exec(coordinate);
      if (!cell || Number(cell[2]) > 2000) {
        throw new HttpError(400, '가져오기 범위는 스프레드시트의 첫 2000행과 702열입니다.');
      }
    }
  }
}

async function checkWorkbook(buffer) {
  const min = Math.max(0, buffer.length - 65557);
  let end = -1;

  for (let offset = buffer.length - 22; offset >= min; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50 &&
        offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) {
      end = offset;
      break;
    }
  }
  const fail = () => new HttpError(400, '유효한 XLSX 파일을 올려 주세요.');
  if (end < 0 || buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6)) throw fail();

  const count = buffer.readUInt16LE(end + 10);
  const directorySize = buffer.readUInt32LE(end + 12);
  const directoryStart = buffer.readUInt32LE(end + 16);
  let offset = directoryStart;
  if (!count || count > 256 || directoryStart + directorySize !== end) throw fail();
  let total = 0;

  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) throw fail();
    const compression = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const unpackedSize = buffer.readUInt32LE(offset + 24);
    const filenameSize = buffer.readUInt16LE(offset + 28);
    const localOffset = buffer.readUInt32LE(offset + 42);
    total += unpackedSize;
    if (total > MAX_UNPACKED_SIZE) throw new HttpError(413, '스프레드시트의 크기가 너무 큽니다.');

    if (localOffset + 30 > directoryStart || buffer.readUInt32LE(localOffset) !== 0x04034b50) throw fail();
    const dataOffset = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    if (dataOffset + compressedSize > directoryStart || ![0, 8].includes(compression)) throw fail();
    if (compression === 0 && compressedSize !== unpackedSize) throw fail();

    const filename = buffer.toString('utf8', offset + 46, offset + 46 + filenameSize);
    const compressed = buffer.subarray(dataOffset, dataOffset + compressedSize);
    let content;
    try {
      content = compression === 0 ? compressed : await inflate(compressed, { maxOutputLength: Math.max(1, unpackedSize) });
    } catch {
      throw fail();
    }
    if (content.length !== unpackedSize) throw fail();
    if (/\.xml(?:\.rels)?$/i.test(filename)) checkXml(content, fail);
    offset += 46 + filenameSize + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  if (offset !== end) throw fail();
}

export async function spreadsheetRows(file) {
  if (!file || typeof file.arrayBuffer !== 'function' || file.size > MAX_WORKBOOK_SIZE) {
    throw new HttpError(413, '2MB 이하의 CSV 또는 XLSX 파일을 올려 주세요.');
  }

  const bytes = await file.arrayBuffer();
  const buffer = Buffer.from(bytes);
  if (/\.(csv|tsv)$/i.test(file.name)) return parseCsv(buffer.toString('utf8'));
  if (!/\.xlsx$/i.test(file.name)) throw new HttpError(400, 'CSV 또는 XLSX 파일을 사용해 주세요.');

  await checkWorkbook(buffer);
  try {
    const { readSheet } = await import('read-excel-file/universal');
    const rows = await readSheet(bytes);
    return rows.map((row) => row.map((cell) => cell == null ? '' : String(cell)));
  } catch {
    throw new HttpError(400, '스프레드시트를 읽을 수 없습니다.');
  }
}
