import { HttpError, json, readJson, transaction } from './db.js';

// The order teachers give a class's exams or materials. Items with no place yet (made before the
// order was set, or since) come first, newest first, so a class whose order was never set reads as
// it always did.
export const listOrder = (alias, newest) => `${alias}.position NULLS FIRST, ${newest} DESC, ${alias}.id`;

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const tables = { exams: 'exams', materials: 'class_materials' };

// Saves the order of all of a class's exams or materials, drafts included: `ids` names each of
// them once, first to last. If one was added or removed meanwhile, nothing changes.
export async function saveOrder(request, kind, classId) {
  const input = await readJson(request, { maxBytes: 128 * 1024 });
  const ids = Array.isArray(input?.ids) ? input.ids : null;
  if (!ids || ids.length > 3000 || ids.some((id) => typeof id !== 'string' || !uuidPattern.test(id))) {
    throw new HttpError(400, '순서를 정할 목록이 올바르지 않습니다.');
  }
  const order = ids.map((id) => id.toLowerCase());
  if (new Set(order).size !== order.length) throw new HttpError(400, '같은 항목이 두 번 들어 있습니다.');
  const table = tables[kind];
  return transaction(async (client) => {
    const { rows } = await client.query(`SELECT id FROM ${table} WHERE class_id = $1 FOR UPDATE`, [classId]);
    const current = new Set(rows.map((row) => row.id));
    if (order.length !== current.size || order.some((id) => !current.has(id))) {
      throw new HttpError(409, '그사이 목록이 바뀌었어요. 새로 고침한 뒤 다시 정해 주세요.');
    }
    await client.query(
      `UPDATE ${table} t SET position = o.position
       FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, position)
       WHERE t.class_id = $1 AND t.id = o.id`,
      [classId, order],
    );
    return json({ ids: order });
  });
}
