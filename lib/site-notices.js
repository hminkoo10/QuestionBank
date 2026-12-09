// 관리자 공지 (db/035-site-notices.sql): the site administrators post notices for everyone, and
// 내 클래스 shows the ones up now at the top. GET /api/notices lists those for any signed-in person;
// /api/admin/notices is the administrators' list and editor.
import { requireUser } from './accounts.js';
import { HttpError, json, query, readJson } from './db.js';

export const NOTICE_TITLE_MAX = 120;
export const NOTICE_BODY_MAX = 2000;
const shownLimit = 10;
const adminLimit = 100;
const uuidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// Up now: not hidden, and not past the time it takes itself down. 클래스 공지 (lib/class-notices.js)
// share these rules and views.
export const shownNow = table => `${table}.visible AND (${table}.ends_at IS NULL OR ${table}.ends_at > now())`;
// What people read; a change to these brings a notice back to those who closed it.
export const contentFields = ['title', 'body', 'important'];

export function publicView(row) {
  return {
    id: row.id, title: row.title, body: row.body, important: row.important,
    // Who posted it; null once that administrator's account is gone.
    authorName: row.author_name ?? null,
    createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
  };
}

export function adminView(row) {
  return {
    ...publicView(row),
    visible: row.visible,
    endsAt: row.ends_at?.toISOString() ?? null,
    shown: row.shown,
  };
}

function text(value, label, { min, max }) {
  const result = typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : null;
  if (result === null || controlCharacters.test(result)) throw new HttpError(400, `${label}을 확인해 주세요.`);
  if (result.length < min) throw new HttpError(400, `${label}을 입력해 주세요.`);
  if (result.length > max) throw new HttpError(400, `${label}은 ${max.toLocaleString('ko-KR')}자까지 쓸 수 있어요.`);
  return result;
}

function flag(value, label) {
  if (typeof value !== 'boolean') throw new HttpError(400, `${label} 항목을 확인해 주세요.`);
  return value;
}

// When the notice takes itself down: null for never, or a time after now within 2000–2099.
function endTime(value) {
  if (value === null) return null;
  const time = typeof value === 'string' ? new Date(value) : null;
  if (!time || Number.isNaN(time.getTime()) || time.getUTCFullYear() < 2000 || time.getUTCFullYear() > 2099) {
    throw new HttpError(400, '공지 내림 시각을 확인해 주세요.');
  }
  if (time.getTime() <= Date.now()) throw new HttpError(400, '공지 내림 시각은 지금보다 뒤로 정해 주세요.');
  return time;
}

// SET for a PATCH of these fields, numbered from $first. Hiding, showing again or a new end time
// leaves updated_at, so a notice someone closed stays closed.
export function noticeChanges(names, first) {
  const edited = names.map((name, index) => contentFields.includes(name) ? `${name} IS DISTINCT FROM $${index + first}` : null).filter(Boolean);
  const stamp = edited.length ? `, updated_at = CASE WHEN ${edited.join(' OR ')} THEN now() ELSE updated_at END` : '';
  return names.map((name, index) => `${name} = $${index + first}`).join(', ') + stamp;
}

// The fields a request sets; a new notice needs a title, and a change may set any of them.
export function noticeInput(body, { creating }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, '공지 내용을 확인해 주세요.');
  const fields = {};
  if (creating || body.title !== undefined) fields.title = text(body.title, '공지 제목', { min: 1, max: NOTICE_TITLE_MAX });
  if (body.body !== undefined) fields.body = text(body.body, '공지 내용', { min: 0, max: NOTICE_BODY_MAX });
  if (body.important !== undefined) fields.important = flag(body.important, '중요 공지');
  if (body.visible !== undefined) fields.visible = flag(body.visible, '공지 표시');
  if (body.endsAt !== undefined) fields.ends_at = endTime(body.endsAt);
  if (!creating && !Object.keys(fields).length) throw new HttpError(400, '바꿀 내용이 없습니다.');
  return fields;
}

const adminSelect = `SELECT n.*, u.name AS author_name, (${shownNow('n')}) AS shown
  FROM site_notices n LEFT JOIN users u ON u.id = n.created_by`;

async function adminNotice(id) {
  const { rows: [row] } = await query(`${adminSelect} WHERE n.id = $1`, [id]);
  if (!row) throw new HttpError(404, '공지를 찾을 수 없습니다.');
  return adminView(row);
}

export async function shownNotices() {
  const { rows } = await query(
    `SELECT n.*, u.name AS author_name FROM site_notices n LEFT JOIN users u ON u.id = n.created_by
      WHERE ${shownNow('n')} ORDER BY n.important DESC, n.created_at DESC, n.id LIMIT ${shownLimit}`,
  );
  return rows.map(publicView);
}

export async function routes(ctx, parts) {
  const { request } = ctx;
  if (parts.length === 1 && parts[0] === 'notices') {
    if (request.method !== 'GET') throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
    await requireUser(request);
    return json({ notices: await shownNotices() });
  }
  if (parts[0] !== 'admin' || parts[1] !== 'notices' || parts.length > 3) return undefined;

  const user = await requireUser(request);
  if (user.role !== 'admin') throw new HttpError(403, '관리자 권한이 필요합니다.');
  const id = parts[2];

  if (id === undefined) {
    if (request.method === 'GET') {
      const { rows } = await query(`${adminSelect} ORDER BY n.created_at DESC, n.id LIMIT ${adminLimit}`);
      return json({ notices: rows.map(adminView) });
    }
    if (request.method === 'POST') {
      const fields = noticeInput(await readJson(request, { maxBytes: 64 * 1024 }), { creating: true });
      const names = Object.keys(fields);
      const { rows: [row] } = await query(
        `INSERT INTO site_notices (${[...names, 'created_by'].join(', ')})
         VALUES (${[...names, 'created_by'].map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`,
        [...Object.values(fields), user.id],
      );
      return json({ notice: await adminNotice(row.id) }, 201);
    }
    throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
  }

  if (!uuidPattern.test(id)) throw new HttpError(404, '공지를 찾을 수 없습니다.');
  if (request.method === 'PATCH') {
    const fields = noticeInput(await readJson(request, { maxBytes: 64 * 1024 }), { creating: false });
    const names = Object.keys(fields);
    const { rowCount } = await query(
      `UPDATE site_notices SET ${noticeChanges(names, 2)} WHERE id = $1`,
      [id, ...Object.values(fields)],
    );
    if (!rowCount) throw new HttpError(404, '공지를 찾을 수 없습니다.');
    return json({ notice: await adminNotice(id) });
  }
  if (request.method === 'DELETE') {
    const { rowCount } = await query('DELETE FROM site_notices WHERE id = $1', [id]);
    if (!rowCount) throw new HttpError(404, '공지를 찾을 수 없습니다.');
    return json({ ok: true });
  }
  throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
}
