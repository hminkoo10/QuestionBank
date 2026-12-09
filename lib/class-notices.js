// 클래스 공지 (db/037-class-notices.sql): a class's teachers post notices for its members, and the
// class page shows the ones up now at the top. /api/classes/:id/notices lists them — every notice
// for the teachers, only those up now for the students — and takes the teachers' changes.
import { requireClass, requireUser } from './accounts.js';
import { HttpError, json, query, readJson } from './db.js';
import { adminView, noticeChanges, noticeInput, publicView, shownNow } from './site-notices.js';
import { rateLimitStorage } from './storage-quota.js';

const shownLimit = 10;
const classLimit = 100;
const uuidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const missing = () => new HttpError(404, '공지를 찾을 수 없습니다.');

const select = `SELECT n.*, u.name AS author_name, (${shownNow('n')}) AS shown
  FROM class_notices n LEFT JOIN users u ON u.id = n.created_by`;

async function teacherNotice(classId, id) {
  const { rows: [row] } = await query(`${select} WHERE n.class_id = $1 AND n.id = $2`, [classId, id]);
  if (!row) throw missing();
  return adminView(row);
}

async function listNotices(classId, canManage) {
  if (canManage) {
    const { rows } = await query(`${select} WHERE n.class_id = $1 ORDER BY n.created_at DESC, n.id LIMIT ${classLimit}`, [classId]);
    return rows.map(adminView);
  }
  const { rows } = await query(
    `${select} WHERE n.class_id = $1 AND ${shownNow('n')}
      ORDER BY n.important DESC, n.created_at DESC, n.id LIMIT ${shownLimit}`,
    [classId],
  );
  return rows.map(publicView);
}

export async function routes(ctx, parts) {
  const [scope, classId, section, id] = parts;
  if (scope !== 'classes' || section !== 'notices') return undefined;
  if (parts.length > 4 || !uuidPattern.test(classId ?? '')) throw missing();
  const { request } = ctx;
  const user = ctx.user ?? await requireUser(request);
  const { canManage } = await requireClass(user, classId, { teacher: request.method !== 'GET' });

  if (id === undefined) {
    if (request.method === 'GET') return json({ notices: await listNotices(classId, canManage) });
    if (request.method === 'POST') {
      await rateLimitStorage(user.id);
      const fields = noticeInput(await readJson(request, { maxBytes: 64 * 1024 }), { creating: true });
      const { rows: [{ total }] } = await query('SELECT COUNT(*)::int AS total FROM class_notices WHERE class_id = $1', [classId]);
      if (total >= classLimit) throw new HttpError(409, `클래스 공지는 ${classLimit}개까지 둘 수 있어요. 지난 공지를 지운 뒤 다시 써 주세요.`);
      const names = ['class_id', ...Object.keys(fields), 'created_by'];
      const { rows: [row] } = await query(
        `INSERT INTO class_notices (${names.join(', ')}) VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`,
        [classId, ...Object.values(fields), user.id],
      );
      return json({ notice: await teacherNotice(classId, row.id) }, 201);
    }
    throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
  }

  if (!uuidPattern.test(id)) throw missing();
  if (request.method === 'GET') {
    const notice = (await listNotices(classId, canManage)).find(item => item.id === id);
    if (!notice) throw missing();
    return json({ notice });
  }
  if (request.method === 'PATCH') {
    const fields = noticeInput(await readJson(request, { maxBytes: 64 * 1024 }), { creating: false });
    const { rowCount } = await query(
      `UPDATE class_notices SET ${noticeChanges(Object.keys(fields), 3)} WHERE class_id = $1 AND id = $2`,
      [classId, id, ...Object.values(fields)],
    );
    if (!rowCount) throw missing();
    return json({ notice: await teacherNotice(classId, id) });
  }
  if (request.method === 'DELETE') {
    const { rowCount } = await query('DELETE FROM class_notices WHERE class_id = $1 AND id = $2', [classId, id]);
    if (!rowCount) throw missing();
    return json({ ok: true });
  }
  throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
}
