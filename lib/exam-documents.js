import { randomUUID } from "node:crypto";
import { HttpError } from "./db.js";

export const documentTypes = ["question", "answer", "explanation"];
export const examPdfLimit = 16 * 1024 * 1024;

function fileName(header) {
  if (!header) return "시험.pdf";
  let text;
  try {
    text = decodeURIComponent(header).normalize("NFC");
  } catch {
    throw new HttpError(400, "PDF 파일 이름을 확인해 주세요.");
  }
  if (!text.isWellFormed() || /[\u0000-\u001f\u007f/\\]/u.test(text) || text.length > 160 || !/\.pdf$/i.test(text)) {
    throw new HttpError(400, "PDF 파일 이름을 확인해 주세요.");
  }
  return text;
}

export function hasPdfSignature(bytes) {
  const start = bytes.subarray(0, 16).toString("latin1");
  const endOffset = Math.max(0, bytes.length - 4096);
  const end = bytes.subarray(endOffset).toString("latin1");
  if (bytes.length < 32 || !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(start)) return false;
  const trailer = /startxref[\r\n\t ]+(\d+)[\r\n\t ]+%%EOF[\r\n\t ]*$/.exec(end);
  if (!trailer) return false;
  const xrefOffset = Number(trailer[1]);
  if (!Number.isSafeInteger(xrefOffset) || xrefOffset < 9 || xrefOffset >= endOffset + trailer.index) return false;
  const xref = bytes.subarray(xrefOffset, xrefOffset + 64).toString("latin1");
  // A PDF may end in either a cross-reference table or a cross-reference stream object.
  return /^(?:xref[\r\n\t ]|\d+[\r\n\t ]+\d+[\r\n\t ]+obj\b)/.test(xref);
}

export async function readExamUpload(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/pdf") {
    throw new HttpError(415, "PDF 파일을 선택해 주세요.");
  }
  if (Number(request.headers.get("content-length")) > examPdfLimit) throw new HttpError(413, "PDF는 16MB 이하로 올려 주세요.");
  const name = fileName(request.headers.get("x-qb-file-name"));
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "PDF 파일을 올려 주세요.");
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > examPdfLimit) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "PDF는 16MB 이하로 올려 주세요.");
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks, size);
  if (!hasPdfSignature(bytes)) throw new HttpError(400, "올바른 PDF 파일을 선택해 주세요.");
  return {name, size, bytes};
}

export async function insertExamDocument(db, examId, kind, upload) {
  const { name, size, bytes } = upload;
  const id = randomUUID();
  await db.query("INSERT INTO exam_documents(id,exam_id,kind,file_name,size,pdf) VALUES ($1,$2,$3,$4,$5,$6)", [id,examId,kind,name,size,bytes]);
  return { id, name, size };
}

export function parsePdfRange(header, size) {
  if (!header) return null;
  const unit = /^bytes=(.*)$/i.exec(header.trim());
  if (!unit || unit[1].includes(",")) return null;
  const match = /^(\d*)-(\d*)$/.exec(unit[1]);
  if (!match || (!match[1] && !match[2])) return false;

  const [, first, last] = match;
  if (!first) {
    const suffix = Number(last);
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1, size } : false;
  }
  const start = Number(first);
  const end = last ? Math.min(size - 1, Number(last)) : size - 1;
  if (start > end) return false;
  return { start, end, size };
}

export async function readExamDocument(db, examId, kind, document, rangeHeader) {
  if (!document) throw new HttpError(404, "시험 PDF를 찾을 수 없습니다.");
  const range = parsePdfRange(rangeHeader, document.size);
  if (range === false) {
    return new Response(null, {
      status: 416,
      headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes */${document.size}`, "Content-Length": "0", "Cache-Control": "no-store" },
    });
  }

  const params = [examId, document.id, kind];
  if (range) params.push(range.start + 1, range.end - range.start + 1);
  const select = range ? "substring(pdf FROM $4::integer FOR $5::integer)" : "pdf";
  const { rows: [row] } = await db.query(`SELECT file_name, ${select} AS pdf FROM exam_documents WHERE exam_id = $1 AND id = $2 AND kind = $3`, params);
  if (!row) throw new HttpError(404, "시험 PDF를 찾을 수 없습니다.");
  return pdfDownload(row.pdf, row.file_name, { acceptRanges: true, range });
}

export function pdfDownload(bytes, name, { acceptRanges = false, range } = {}) {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16));
  const headers = {
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="exam.pdf"; filename*=UTF-8''${encoded}`,
    "Content-Length": String(bytes.byteLength),
    "Cache-Control": "no-store",
    "Content-Security-Policy": "sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  };
  if (acceptRanges) headers["Accept-Ranges"] = "bytes";
  if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${range.size}`;
  return new Response(bytes, { status: range ? 206 : 200, headers });
}

export async function removeUnusedExamDocuments(db, examId, documents) {
  const keep = Object.values(documents ?? {}).map(({id}) => id);
  await db.query(`
    DELETE FROM exam_documents d
    WHERE d.exam_id = $1 AND NOT (d.id = ANY($2::uuid[]))
      AND NOT EXISTS (
        SELECT 1 FROM exam_versions v
        WHERE v.exam_id = d.exam_id AND v.content->'documents'->d.kind->>'id' = d.id::text
      )
  `, [examId, keep]);
}

export async function duplicateExamDocuments(db, source, destinationId) {
  const records = {};
  for (const kind of documentTypes) {
    const current = source.draft.documents?.[kind];
    if (!current) continue;
    const id = randomUUID();
    const { rows: [row] } = await db.query(`
      INSERT INTO exam_documents(id,exam_id,kind,file_name,size,pdf)
      SELECT $1,$2,kind,file_name,size,pdf FROM exam_documents WHERE exam_id = $3 AND id = $4 AND kind = $5
      RETURNING file_name, size
    `, [id,destinationId,source.id,current.id,kind]);
    if (!row) throw new HttpError(409, "복제할 시험 PDF를 찾을 수 없습니다.");
    records[kind] = { id, name: row.file_name, size: row.size };
  }
  return records;
}
