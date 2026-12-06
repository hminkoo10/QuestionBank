// The AI log: a record of every request QuestionBank sends to the AI (db/017-ai-log.sql), and
// the administrator's view of it: a summary of use and tokens, the entries with filters, one
// entry in full, and a CSV download. A class's teachers see the questions asked to the AI helper
// in their class the same way, without the AI's model, tokens and errors.
// Writing an entry never fails the request it records.
import { requireClass, requireUser } from './accounts.js';
import { HttpError, json, query } from './db.js';
import { AI_PROVIDERS } from './ai-options.js';

export const LOG_KINDS = ['chat', 'grade', 'test'];
export const LOG_STATUSES = ['ok', 'off_topic', 'limited', 'refused', 'error', 'stopped'];
const keepDays = 90;
const pageSize = 5;
const classPageSize = 10;
const largestPage = 50;
const idPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const csvLimit = 5000;
const previewLength = 160;
const promptLimit = 4000;
const replyLimit = 8000;

const clip = (value, size) => typeof value === 'string'
  ? value.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, size) : '';
const count = value => Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), 2_147_483_647) : null;

// Tokens and the model that answered, from a Claude message (which may come from a fallback
// model) or an OpenAI-style usage object. Cached input counts as input.
export function claudeUsage(message) {
  const usage = message?.usage;
  return {
    model: typeof message?.model === 'string' ? message.model : undefined,
    inputTokens: usage ? (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) : undefined,
    outputTokens: usage?.output_tokens,
  };
}

export function chatUsage(model, usage) {
  return { model: typeof model === 'string' && model ? model : undefined, inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens };
}

// What went wrong, for the administrator: the provider's status and own words where it gave them.
export function errorDetail(error) {
  if (!error) return '';
  const status = Number.isInteger(error.status) ? `(${error.status}) ` : '';
  return clip(`${status}${error.message || error.name || '알 수 없는 오류'}`, 500);
}

let lastPrune = 0;

export async function logAi(entry) {
  try {
    await query(
      `INSERT INTO ai_log (kind, status, user_id, class_id, exam_id, attempt_id, exam_title, question_number,
         provider, model, input_tokens, output_tokens, duration_ms, prompt, reply, error, material_id, material_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [
        entry.kind, entry.status, entry.userId ?? null, entry.classId ?? null, entry.examId ?? null, entry.attemptId ?? null,
        clip(entry.examTitle, 300), clip(String(entry.questionNumber ?? ''), 20), clip(entry.provider, 40), clip(entry.model, 200),
        count(entry.inputTokens), count(entry.outputTokens), count(entry.durationMs) ?? 0,
        clip(entry.prompt, promptLimit), clip(entry.reply, replyLimit), clip(entry.error, 500),
        entry.materialId ?? null, clip(entry.materialType, 20),
      ],
    );
    if (Date.now() - lastPrune > 3_600_000) {
      lastPrune = Date.now();
      await query(`DELETE FROM ai_log WHERE created_at < now() - interval '${keepDays} days'`);
    }
  } catch (error) {
    console.error('QuestionBank AI log error', { code: error?.code ?? null, name: error?.name });
  }
}

// --- Reading ---------------------------------------------------------------------------------

// Filters from the query string: kind, status, who or what (q), and a page cursor (before).
// With `classId`, only the AI helper's questions in that class, and also by who asked (user)
// and about which exam or study material (exam, material).
export function logFilters(params, { classId = null } = {}) {
  const where = [];
  const values = [];
  const add = (sql, value) => { values.push(value); where.push(sql.replaceAll('$?', `$${values.length}`)); };
  if (classId) {
    add('l.class_id = $?', classId);
    where.push("l.kind = 'chat'");
    for (const [key, column] of [['user', 'l.user_id'], ['exam', 'l.exam_id'], ['material', 'l.material_id']]) {
      const id = params.get(key);
      if (idPattern.test(id ?? '')) add(`${column} = $?`, id);
    }
  } else {
    const kind = params.get('kind');
    if (LOG_KINDS.includes(kind)) add('l.kind = $?', kind);
  }
  const status = params.get('status');
  if (LOG_STATUSES.includes(status)) add('l.status = $?', status);
  const search = (params.get('q') ?? '').trim().slice(0, 100);
  if (search) {
    add(`(u.name ILIKE $? OR u.username ILIKE $? OR s.name ILIKE $? OR s.username ILIKE $?
          OR c.name ILIKE $? OR l.exam_title ILIKE $? OR l.model ILIKE $? OR l.prompt ILIKE $?)`,
    `%${search.replace(/[\\%_]/g, match => `\\${match}`)}%`);
  }
  const before = params.get('before');
  if (/^\d{1,18}$/.test(before ?? '')) add('l.id < $?', before);
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', values };
}

const fromLog = `FROM ai_log l
  LEFT JOIN users u ON u.id = l.user_id
  LEFT JOIN exam_attempts a ON a.id = l.attempt_id
  LEFT JOIN users s ON s.id = a.user_id
  LEFT JOIN classes c ON c.id = l.class_id
  LEFT JOIN class_members m ON m.class_id = l.class_id AND m.user_id = l.user_id`;
const logColumns = `l.*, u.name AS user_name, u.username AS user_username, a.user_id AS student_id,
  s.name AS student_name, s.username AS student_username, c.name AS class_name, m.role AS member_role`;

const preview = text => text.length > previewLength ? `${text.slice(0, previewLength).trimEnd()}…` : text;

// A class's teachers see what was asked and answered, not which AI answered or what it cost.
function classView({ provider, providerLabel, model, inputTokens, outputTokens, durationMs, error, ...entry }, row) {
  return { ...entry, examId: row.exam_id, materialId: row.material_id, attemptId: row.attempt_id, role: row.member_role ?? null };
}

function entryView(row, full) {
  return {
    id: String(row.id), at: row.created_at, kind: row.kind, status: row.status,
    user: row.user_id && row.user_name ? { id: row.user_id, name: row.user_name, username: row.user_username } : null,
    // Whose answer it was, when someone else asked: the AI grading a student's essay, or a
    // teacher asking the helper about a student's attempt.
    student: row.student_id && row.student_id !== row.user_id && row.student_name ? { name: row.student_name, username: row.student_username } : null,
    className: row.class_name ?? null, examTitle: row.exam_title, questionNumber: row.question_number,
    // A question about a study material rather than an exam question: its kind, and the title in examTitle.
    materialType: row.material_type || null,
    provider: row.provider, providerLabel: AI_PROVIDERS[row.provider]?.label ?? row.provider, model: row.model,
    inputTokens: row.input_tokens, outputTokens: row.output_tokens, durationMs: row.duration_ms,
    ...(full ? { prompt: row.prompt, reply: row.reply } : { prompt: preview(row.prompt), reply: preview(row.reply) }),
    error: row.error,
  };
}

// One page of entries, newest first. With `classId`, a class's AI helper questions as its
// teachers see them, `limit` to a page (up to 50).
export async function readLog(params, { classId = null } = {}) {
  const { where, values } = logFilters(params, { classId });
  const asked = Number(params.get('limit'));
  const size = classId ? (Number.isInteger(asked) && asked >= 1 ? Math.min(asked, largestPage) : classPageSize) : pageSize;
  const { rows } = await query(`SELECT ${logColumns} ${fromLog} ${where} ORDER BY l.id DESC LIMIT ${size + 1}`, values);
  const more = rows.length > size;
  const page = rows.slice(0, size);
  const view = row => classId ? classView(entryView(row, false), row) : entryView(row, false);
  return { entries: page.map(view), next: more ? String(page.at(-1).id) : null };
}

export async function readEntry(id, { classId = null } = {}) {
  if (!/^\d{1,18}$/.test(String(id))) throw new HttpError(404, '기록을 찾을 수 없습니다.');
  const { rows: [row] } = classId
    ? await query(`SELECT ${logColumns} ${fromLog} WHERE l.id = $1 AND l.class_id = $2 AND l.kind = 'chat'`, [id, classId])
    : await query(`SELECT ${logColumns} ${fromLog} WHERE l.id = $1`, [id]);
  if (!row) throw new HttpError(404, '기록을 찾을 수 없습니다.');
  return classId ? classView(entryView(row, true), row) : entryView(row, true);
}

// Use over three spans (today in Korean time, the last 7 and 30 days) and by model over 30 days.
const todayStart = "(date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')";
const spans = { today: todayStart, week: "now() - interval '7 days'", month: "now() - interval '30 days'" };

export async function logSummary() {
  const columns = Object.entries(spans).flatMap(([name, start]) => [
    `count(*) FILTER (WHERE kind = 'chat' AND created_at >= ${start}) AS ${name}_chat`,
    `count(*) FILTER (WHERE kind = 'grade' AND created_at >= ${start}) AS ${name}_grade`,
    `count(*) FILTER (WHERE status = 'off_topic' AND created_at >= ${start}) AS ${name}_off_topic`,
    `count(*) FILTER (WHERE status = 'error' AND created_at >= ${start}) AS ${name}_errors`,
    `coalesce(sum(input_tokens) FILTER (WHERE created_at >= ${start}), 0) AS ${name}_input`,
    `coalesce(sum(output_tokens) FILTER (WHERE created_at >= ${start}), 0) AS ${name}_output`,
  ]);
  const [{ rows: [totals] }, { rows: models }] = await Promise.all([
    query(`SELECT ${columns.join(', ')} FROM ai_log WHERE created_at >= ${spans.month}`),
    query(`SELECT provider, model, count(*) AS requests, coalesce(sum(input_tokens), 0) AS input, coalesce(sum(output_tokens), 0) AS output
             FROM ai_log WHERE created_at >= ${spans.month} AND model <> ''
            GROUP BY provider, model ORDER BY requests DESC, model LIMIT 12`),
  ]);
  const span = name => ({
    chat: Number(totals[`${name}_chat`]), grade: Number(totals[`${name}_grade`]), offTopic: Number(totals[`${name}_off_topic`]),
    errors: Number(totals[`${name}_errors`]), inputTokens: Number(totals[`${name}_input`]), outputTokens: Number(totals[`${name}_output`]),
  });
  return {
    today: span('today'), week: span('week'), month: span('month'), keepDays,
    models: models.map(row => ({
      providerLabel: AI_PROVIDERS[row.provider]?.label ?? row.provider, model: row.model,
      requests: Number(row.requests), inputTokens: Number(row.input), outputTokens: Number(row.output),
    })),
  };
}

// --- CSV -------------------------------------------------------------------------------------

export const KIND_NAMES = { chat: 'AI 도우미 질문', grade: '서술형 채점', test: '연결 확인' };
export const MATERIAL_NAMES = { cards: '암기카드', pdf: 'PDF 자료', link: '링크 자료', passage: '지문 모음', assignment: '과제', notice: '공지' };
export const STATUS_NAMES = { ok: '성공', off_topic: '공부와 무관', limited: '길이 제한', refused: '답하지 않음', error: '오류', stopped: '중단' };
const ROLE_NAMES = { owner: '선생님', teacher: '선생님', student: '학생' };

function csvCell(value) {
  const text = String(value ?? '');
  const cell = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${cell.replaceAll('"', '""')}"`;
}

const seoul = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium' });

function csvResponse(lines, name) {
  const day = seoul.format(new Date()).slice(0, 10);
  return new Response(`\uFEFF${lines.map(line => line.map(csvCell).join(',')).join('\r\n')}`, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}-${day}.csv"` },
  });
}

const aboutText = view => view.materialType ? `${MATERIAL_NAMES[view.materialType] ?? '자료'}: ${view.examTitle}` : view.examTitle;

// A class's AI helper questions for its teachers: who asked, about what, and the answer.
async function classCsv(params, classId) {
  const { where, values } = logFilters(params, { classId });
  const { rows } = await query(`SELECT ${logColumns} ${fromLog} ${where} ORDER BY l.id DESC LIMIT ${csvLimit}`, values);
  const lines = [['시각(한국)', '결과', '질문한 사람', '아이디', '역할', '답안 학생', '시험·자료', '문항', '질문', 'AI 답']];
  for (const row of rows) {
    const view = entryView(row, true);
    lines.push([
      seoul.format(row.created_at), STATUS_NAMES[view.status], view.user?.name ?? '', view.user?.username ?? '',
      ROLE_NAMES[row.member_role] ?? '', view.student?.name ?? '', aboutText(view), view.questionNumber, view.prompt, view.reply,
    ]);
  }
  return csvResponse(lines, 'ai-questions');
}

async function logCsv(params) {
  const { where, values } = logFilters(params);
  const { rows } = await query(`SELECT ${logColumns} ${fromLog} ${where} ORDER BY l.id DESC LIMIT ${csvLimit}`, values);
  const lines = [[
    '시각(한국)', '종류', '결과', '요청한 사람', '아이디', '답안 학생', '학생 아이디', '클래스', '시험·자료', '문항',
    'AI', '모델', '입력 토큰', '출력 토큰', '걸린 시간(초)', '질문·답안', '답·피드백', '오류',
  ]];
  for (const row of rows) {
    const view = entryView(row, true);
    lines.push([
      seoul.format(row.created_at), KIND_NAMES[view.kind], STATUS_NAMES[view.status],
      view.user?.name ?? (view.kind === 'grade' ? '자동 채점' : ''), view.user?.username ?? '',
      view.student?.name ?? '', view.student?.username ?? '', view.className ?? '',
      aboutText(view), view.questionNumber,
      view.providerLabel, view.model, view.inputTokens ?? '', view.outputTokens ?? '', (view.durationMs / 1000).toFixed(1),
      view.prompt, view.reply, view.error,
    ]);
  }
  return csvResponse(lines, 'ai-log');
}

// --- Routes ------------------------------------------------------------------------------------

// classes/{classId}/ai-log[/{id}] and ai-log.csv: the AI helper's questions in one class, for
// its teachers and the site's administrators.
async function classRoutes(ctx, parts) {
  const [, classId, name, id] = parts;
  if (!['ai-log', 'ai-log.csv'].includes(name) || parts.length > (name === 'ai-log' ? 4 : 3)) return undefined;
  if (ctx.request.method !== 'GET') throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
  if (!idPattern.test(classId)) throw new HttpError(404, '클래스를 찾을 수 없습니다.');
  const user = ctx.user ?? await requireUser(ctx.request);
  await requireClass(user, classId, { teacher: true });
  const params = new URL(ctx.request.url).searchParams;
  if (name === 'ai-log.csv') return classCsv(params, classId);
  if (id) return json({ entry: await readEntry(id, { classId }) });
  return json({ ...await readLog(params, { classId }), keepDays });
}

export async function routes(ctx, parts) {
  const request = ctx.request;
  if (parts[0] === 'classes' && parts.length >= 3) return classRoutes(ctx, parts);
  if (request.method !== 'GET' || parts.length < 3 || parts.slice(0, 2).join('/') !== 'admin/ai') return undefined;
  const name = parts[2];
  if (!['log', 'log.csv'].includes(name) || parts.length > (name === 'log' ? 4 : 3)) return undefined;
  const user = await requireUser(request);
  if (user.role !== 'admin') throw new HttpError(403, '관리자 권한이 필요합니다.');
  const params = new URL(request.url).searchParams;
  if (name === 'log.csv') return logCsv(params);
  if (parts.length === 4) return json({ entry: await readEntry(parts[3]) });
  const [log, summary] = await Promise.all([readLog(params), params.has('before') ? null : logSummary()]);
  return json({ ...log, ...(summary ? { summary } : {}) });
}
