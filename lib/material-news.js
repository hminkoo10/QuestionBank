import { query } from './db.js';

// 새 자료: study materials published in a class since the viewer joined it, in the last 30 days,
// that someone else posted and the viewer has not opened since. They show on the class card, in a
// notice on the class page and as a tag on the material.

export const NEWS_DAYS = 30;

// Whether the material `m` is new to the user whose id is the query parameter `user` (e.g. '$2').
export const isNewMaterial = (m, user) => `(
  ${m}.published AND ${m}.published_at > now() - interval '${NEWS_DAYS} days'
  AND ${m}.created_by IS DISTINCT FROM ${user}
  AND EXISTS (SELECT 1 FROM class_members nm WHERE nm.class_id = ${m}.class_id AND nm.user_id = ${user} AND nm.joined_at < ${m}.published_at)
  AND NOT EXISTS (SELECT 1 FROM material_reads nr WHERE nr.material_id = ${m}.id AND nr.user_id = ${user} AND nr.read_at >= ${m}.published_at))`;

// How many new materials each of these classes has for the user.
export async function newsCounts(classIds, userId) {
  if (!classIds.length) return [];
  const { rows } = await query(
    `SELECT m.class_id, COUNT(*)::int AS total FROM class_materials m
      WHERE m.class_id = ANY($1) AND ${isNewMaterial('m', '$2')} GROUP BY m.class_id`,
    [classIds, userId],
  );
  return rows;
}

// The newest few for the class page's notice, and how many there are.
export async function classNews(classId, userId, limit = 5) {
  const { rows } = await query(
    `SELECT m.id, m.type, m.title, m.published_at, COUNT(*) OVER ()::int AS total FROM class_materials m
      WHERE m.class_id = $1 AND ${isNewMaterial('m', '$2')}
      ORDER BY m.published_at DESC, m.id LIMIT $3`,
    [classId, userId, limit],
  );
  return {
    count: rows[0]?.total ?? 0,
    materials: rows.map(row => ({ id: row.id, type: row.type, title: row.title, publishedAt: row.published_at })),
  };
}

export async function markRead(run, materialIds, userId) {
  if (!materialIds.length) return;
  await run(
    `INSERT INTO material_reads (material_id, user_id, read_at) SELECT id, $2, now() FROM unnest($1::uuid[]) AS id
     ON CONFLICT (material_id, user_id) DO UPDATE SET read_at = now()`,
    [materialIds, userId],
  );
}

// 모두 읽음: everything new in the class counts as seen.
export async function markClassRead(classId, userId) {
  await query(
    `INSERT INTO material_reads (material_id, user_id, read_at)
     SELECT m.id, $2, now() FROM class_materials m WHERE m.class_id = $1 AND ${isNewMaterial('m', '$2')}
     ON CONFLICT (material_id, user_id) DO UPDATE SET read_at = now()`,
    [classId, userId],
  );
}
