import { DATE_RANGE_MESSAGE, yearInRange } from './date-input.js';
import { randomUUID } from 'node:crypto';
import { requireClass, requireUser, runsClass } from './accounts.js';
import { answerMaterial, clearHistory, materialHistory } from './ai-assistant.js';
import { cardLiveRoutes, openLiveRooms } from './card-live.js';
import { cardRecords } from './card-text.js';
import { answerMatches } from './card-answers.js';
import { HttpError, json, query, readJson, transaction } from './db.js';
import { listOrder, saveOrder } from './list-order.js';
import { parseCsv, spreadsheetRows } from './material-import.js';
import { rateLimitStorage } from './storage-quota.js';
import { classNews, isNewMaterial, markClassRead, markRead } from './material-news.js';

const types = new Set(['cards', 'pdf', 'link', 'passage', 'assignment', 'notice']);
const reviewModes = new Set(['flip', 'write', 'multiple', 'match', 'spell', 'review', 'listen', 'test', 'timed-test', 'weak', 'favorites']);
const reviewResults = new Set(['again', 'hard', 'good', 'easy']);
// Study families tracked separately, like separate completion rates for
// memorizing, recalling from choices and spelling an answer out.
const modeFamilies = {
  flip: 'memorize', review: 'memorize',
  multiple: 'recall', match: 'recall',
  write: 'spell', spell: 'spell', listen: 'spell', test: 'spell',
};
// The modes that go through a family's cards in 회차: 암기, 리콜, and 스펠 with 철자 배열 and 듣고 쓰기.
const passModes = new Set(['flip', 'multiple', 'write', 'spell', 'listen']);
const studyFamilies = new Set(Object.values(modeFamilies));
const cardLimit = 500;
const attachmentLimit = 10 * 1024 * 1024;
const day = 24 * 60 * 60 * 1000;
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function uuid(value, label) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new HttpError(400, `${label} 식별자가 올바르지 않습니다.`);
  return value.toLowerCase();
}

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'JSON 객체가 필요합니다.');
  }
  return value;
}

function string(value, label, limit, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.includes('\u0000') || value.length > limit || (required && !value.trim())) {
    throw new HttpError(400, `${label}은(는) ${required ? '비워 둘 수 없으며 ' : ''}${limit}자 이하여야 합니다.`);
  }
  return value.trim();
}

function httpUrl(value, label) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Reject malformed URLs below.
  }
  throw new HttpError(400, `${label}에 유효한 HTTP(S) 주소를 입력해 주세요.`);
}

function cardImage(value) {
  if (!value) return '';
  if (typeof value === 'string' && value.length <= 500000 &&
      /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value)) return value;
  return httpUrl(string(value, '카드 이미지', 2048), '카드 이미지') || '';
}

function normalizeCards(value) {
  if (!Array.isArray(value) || value.length > cardLimit) {
    throw new HttpError(400, `카드는 최대 ${cardLimit}장까지 만들 수 있습니다.`);
  }
  const ids = new Set();
  return value.map((input) => {
    const card = object(input);
    const id = card.id ? uuid(card.id, '카드') : randomUUID();
    if (ids.has(id)) throw new HttpError(400, '중복된 카드 식별자가 있습니다.');
    ids.add(id);
    return {
      id,
      front: string(card.front, '카드 앞면', 2000, true),
      back: string(card.back, '카드 뒷면', 4000, true),
      frontImage: cardImage(card.frontImage),
      backImage: cardImage(card.backImage),
      pronunciation: string(card.pronunciation, '읽을 문구', 2000),
      example: string(card.example, '예문', 2000),
    };
  });
}

function timestamp(value, label) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new HttpError(400, `${label} 시각에 시간대(Z 또는 +09:00 등)를 포함해 주세요.`);
  }
  if (!yearInRange(value)) throw new HttpError(400, `${label} ${DATE_RANGE_MESSAGE}`);
  return new Date(value);
}

function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${label}은(는) ${min}~${max} 사이의 정수여야 합니다.`);
  }
  return value;
}

// Points and grades may carry two decimal places, such as 2.5점.
function decimal(value, label, min, max) {
  const scaled = Math.round(value * 100);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || Math.abs(value * 100 - scaled) > 1e-6) {
    throw new HttpError(400, `${label}은(는) ${min}~${max} 사이에서 소수점 둘째 자리까지 입력해 주세요.`);
  }
  return scaled / 100;
}

function studyGoal(value) {
  if (value == null) return null;
  const goal = object(value);
  return { minMastered: integer(goal.minMastered, '목표 암기 카드 수', 1, cardLimit), dueAt: timestamp(goal.dueAt, '목표 마감') };
}

function fields(input, previous = {}) {
  object(input);
  const type = previous.type ?? input.type;
  if (!types.has(type)) throw new HttpError(400, '자료 유형을 선택해 주세요.');
  if ('type' in input && input.type !== type) throw new HttpError(400, '저장된 자료의 유형은 바꿀 수 없습니다.');
  function value(key, fallback) {
    if (key in input) return input[key];
    return previous[key] ?? fallback;
  }

  const url = type === 'link' ? httpUrl(string(value('url'), '링크', 2048), '링크') : null;
  const cards = type === 'cards' ? ('cards' in input ? normalizeCards(input.cards) : previous.cards ?? []) : [];
  const assignment = type === 'assignment';
  const late = value('allowLate', false);
  if (assignment && typeof late !== 'boolean') throw new HttpError(400, '지각 제출 여부가 올바르지 않습니다.');
  return {
    type,
    title: string(value('title'), '제목', 180, true),
    description: string(value('description'), '소개', 4000),
    content: string(value('content'), '본문', 100000),
    url,
    cards,
    studyGoal: type === 'cards' ? ('studyGoal' in input ? studyGoal(input.studyGoal) : previous.studyGoal ?? null) : null,
    dueAt: assignment ? ('dueAt' in input ? timestamp(input.dueAt, '마감') : previous.dueAt) ?? null : null,
    points: assignment ? decimal(value('points', 100), '배점', 0.01, 10000) : 100,
    allowLate: assignment && late,
  };
}

function material(row, pathClassId) {
  return {
    id: row.id,
    classId: row.class_id ?? pathClassId,
    type: row.type,
    title: row.title,
    description: row.description,
    content: row.content,
    url: row.url,
    cards: row.cards ?? [],
    cardCount: row.card_count ?? row.cards?.length ?? 0,
    studyGoal: row.study_goal ?? null,
    status: row.published ? 'published' : 'draft',
    published: row.published,
    publishedAt: row.published_at ?? null,
    // 게시한 선생님, and for the teachers the one who made it; null once that account is gone.
    publishedBy: row.published ? row.publisher_name ?? null : null,
    ...(row.author_name === undefined ? {} : { authorName: row.author_name }),
    ...(row.is_new === undefined ? {} : { isNew: row.is_new }),
    dueAt: row.due_at,
    points: row.points,
    allowLate: row.allow_late,
    fileName: row.file_name ?? null,
    fileSize: row.file_size ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const fileFields = 'f.name AS file_name, octet_length(f.body) AS file_size';
// Who published the material, and for the teachers (canManage) who made it.
const people = (canManage) => `(SELECT name FROM users WHERE id = m.published_by) AS publisher_name${canManage
  ? ', (SELECT name FROM users WHERE id = m.created_by) AS author_name' : ''}`;

async function findMaterial(run, classId, id, canManage, lock = '') {
  const { rows } = await run(
    `SELECT m.*, ${fileFields}, ${people(canManage)} FROM class_materials m
     LEFT JOIN material_files f ON f.material_id = m.id
     WHERE m.class_id = $1 AND m.id = $2 AND ($3 OR m.published) ${lock}`,
    [classId, id, canManage],
  );
  if (!rows.length) throw new HttpError(404, '자료를 찾을 수 없습니다.');
  return material(rows[0], classId);
}

async function record(run, classId, materialId, user, action) {
  await run(
    'INSERT INTO class_material_events (class_id, material_id, actor_id, action) VALUES ($1, $2, $3, $4)',
    [classId, materialId, user.id, action],
  );
}

// List rows carry what each viewer acts on next: a learner's own deck mastery and
// assignment submission, or a teacher's counts of student submissions and grading
// (a teacher's own practice submissions are left out).
async function listProgress(classId, user, canManage) {
  if (canManage) {
    const [{ rows }, { rows: [members] }] = await Promise.all([
      query(
        `SELECT s.material_id, COUNT(*)::int AS submitted, (COUNT(*) FILTER (WHERE s.graded_at IS NULL))::int AS to_grade
         FROM assignment_submissions s JOIN class_materials m ON m.id = s.material_id
         WHERE m.class_id = $1 AND NOT ${runsClass('s.student_id', 'm.class_id')} GROUP BY s.material_id`,
        [classId],
      ),
      query("SELECT COUNT(*)::int AS total FROM class_members WHERE class_id = $1 AND role = 'student'", [classId]),
    ]);
    return {
      byMaterial: new Map(rows.map((row) => [row.material_id, { submitted: row.submitted, toGrade: row.to_grade }])),
      studentCount: members.total,
    };
  }
  const { rows } = await query(
    `SELECT m.id, m.type, cp.reviewed, cp.mastered, s.submitted_at, s.score, s.graded_at
     FROM class_materials m
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS reviewed, (COUNT(*) FILTER (WHERE p.streak >= 3))::int AS mastered
       FROM card_progress p
       WHERE p.material_id = m.id AND p.student_id = $2
         AND p.card_id IN (SELECT (card->>'id')::uuid FROM jsonb_array_elements(m.cards) card)
     ) cp ON m.type = 'cards'
     LEFT JOIN assignment_submissions s ON s.material_id = m.id AND s.student_id = $2
     WHERE m.class_id = $1 AND m.published AND m.type IN ('cards', 'assignment')`,
    [classId, user.id],
  );
  return {
    byMaterial: new Map(rows.map((row) => [row.id, row.type === 'cards'
      ? { reviewed: row.reviewed, mastered: row.mastered }
      : { submittedAt: row.submitted_at, score: row.graded_at ? row.score : null, graded: Boolean(row.graded_at) }])),
  };
}

async function listMaterials(classId, user, canManage) {
  // Each row says whether it is new to the viewer (새 자료); MCP tokens get no such flag.
  const { rows } = await query(
    `SELECT m.id, m.class_id, m.type, m.title, m.description, m.url, m.published, m.published_at,
       m.due_at, m.points, m.allow_late, m.study_goal, m.created_at, m.updated_at, ${fileFields}, ${people(canManage)},
       jsonb_array_length(m.cards) AS card_count${user ? `, ${isNewMaterial('m', '$3')} AS is_new` : ''}
     FROM class_materials m LEFT JOIN material_files f ON f.material_id = m.id
     WHERE m.class_id = $1 AND ($2 OR m.published)
     ORDER BY ${listOrder('m', 'm.updated_at')}`,
    user ? [classId, canManage, user.id] : [classId, canManage],
  );
  const materials = rows.map((item) => material(item, classId));
  if (!user) return json({ materials });
  const { byMaterial, studentCount } = await listProgress(classId, user, canManage);
  return json({
    materials: materials.map((item) => ({ ...item, progress: byMaterial.get(item.id) ?? null })),
    ...(canManage ? { studentCount } : {}),
  });
}

async function writeMaterial(request, classId, id, user) {
  const input = await readJson(request, { maxBytes: 8 * 1024 * 1024 });
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const previous = id ? await findMaterial(run, classId, id, true, 'FOR UPDATE OF m') : undefined;
    const next = fields(input, previous);
    if (previous?.published) verifyPublish({ ...previous, ...next });

    const target = id || randomUUID();
    const values = [
      target, classId, next.type, next.title, next.description, next.content,
      next.url, JSON.stringify(next.cards), next.dueAt, next.points, next.allowLate,
      next.studyGoal ? JSON.stringify(next.studyGoal) : null,
    ];
    if (id) {
      await run(
        `UPDATE class_materials SET type=$3, title=$4, description=$5, content=$6, url=$7,
         cards=$8, due_at=$9, points=$10, allow_late=$11, study_goal=$12, updated_at=now() WHERE id=$1 AND class_id=$2`,
        values,
      );
    } else {
      await run(
        `INSERT INTO class_materials
         (id, class_id, type, title, description, content, url, cards, due_at, points, allow_late, study_goal, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [...values, user.id],
      );
    }

    if (id && next.type === 'cards' && 'cards' in input) {
      const ids = next.cards.map((card) => card.id);
      await run('DELETE FROM card_progress WHERE material_id = $1 AND NOT (card_id = ANY($2::uuid[]))', [id, ids]);
      await run('DELETE FROM card_favorites WHERE material_id = $1 AND NOT (card_id = ANY($2::uuid[]))', [id, ids]);
      await run('DELETE FROM card_mode_results WHERE material_id = $1 AND NOT (card_id = ANY($2::uuid[]))', [id, ids]);
    }
    await record(run, classId, target, user, id ? 'update' : 'create');
    return json({ material: await findMaterial(run, classId, target, true) }, id ? 200 : 201);
  });
}

function verifyPublish(item) {
  if (item.type === 'cards' && !item.cards.length) throw new HttpError(400, '공개하기 전에 카드를 추가해 주세요.');
  if (item.type === 'pdf' && !item.fileName) throw new HttpError(400, '공개하기 전에 PDF 파일을 올려 주세요.');
  if (item.type === 'link' && !item.url) throw new HttpError(400, '공개하기 전에 링크 주소를 입력해 주세요.');
}

async function publish(request, classId, id, user) {
  const { published } = object(await readJson(request));
  if (typeof published !== 'boolean') throw new HttpError(400, '게시 여부를 확인해 주세요.');
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, true, 'FOR UPDATE OF m');
    if (published) verifyPublish(item);
    // Publishing (again) announces the material to the class as new.
    await run(`UPDATE class_materials SET published=$1, updated_at=now(),
               published_at = CASE WHEN $1 AND NOT published THEN now() ELSE published_at END,
               published_by = CASE WHEN NOT $1 THEN NULL WHEN NOT published THEN $3 ELSE published_by END
               WHERE id=$2`, [published, id, user.id]);
    await record(run, classId, id, user, published ? 'publish' : 'unpublish');
    return json({ material: await findMaterial(run, classId, id, true) });
  });
}

async function remove(classId, id, user) {
  return transaction(async (client) => {
    const run = client.query.bind(client);
    await findMaterial(run, classId, id, true, 'FOR UPDATE OF m');
    await run('DELETE FROM class_materials WHERE class_id = $1 AND id = $2', [classId, id]);
    await record(run, classId, id, user, 'delete');
    return json({ deleted: true });
  });
}

async function duplicate(request, classId, id, user) {
  let destination = classId;
  const hasBody = request.body && request.headers.has('content-type') && request.headers.get('content-length') !== '0';
  if (hasBody) {
    const { destinationClassId } = object(await readJson(request, { maxBytes: 1024 }));
    if (destinationClassId !== undefined) destination = uuid(destinationClassId, '복사 대상 클래스');
  }
  if (destination !== classId) await requireClass(user, destination, { teacher: true });

  return transaction(async (client) => {
    const run = client.query.bind(client);
    const source = await findMaterial(run, classId, id, true, 'FOR SHARE OF m');
    const target = randomUUID();
    const cards = source.cards.map((card) => ({ ...card, id: randomUUID() }));
    const title = destination === classId ? source.title.slice(0, 170) + ' (복제)' : source.title;
    const goal = source.studyGoal ? { ...source.studyGoal, dueAt: null } : null;
    await run(
      `INSERT INTO class_materials
       (id, class_id, created_by, type, title, description, content, url, cards, points, allow_late, study_goal)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [target, destination, user.id, source.type, title, source.description,
        source.content, source.url, JSON.stringify(cards), source.points, source.allowLate, goal ? JSON.stringify(goal) : null],
    );
    await run('INSERT INTO material_files SELECT $1, name, body FROM material_files WHERE material_id=$2', [target, id]);
    await record(run, destination, target, user, 'duplicate');
    return json({ material: await findMaterial(run, destination, target, true) }, 201);
  });
}

async function formData(request, maxBytes) {
  // Limit the actual stream as well as the advertised size before the multipart parser buffers it.
  if (Number(request.headers.get('content-length') || 0) > maxBytes) {
    throw new HttpError(413, '첨부 파일이 너무 큽니다.');
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
    throw new HttpError(400, '첨부 파일을 선택해 주세요.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, '첨부 파일을 선택해 주세요.');
  const chunks = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, '첨부 파일이 너무 큽니다.');
    }
    chunks.push(value);
  }
  try {
    return await new Response(new Blob(chunks), { headers: { 'Content-Type': request.headers.get('content-type') } }).formData();
  } catch {
    throw new HttpError(400, '첨부 파일을 읽을 수 없습니다.');
  }
}

async function upload(request, classId, id, user) {
  const data = await formData(request, attachmentLimit + 65536);
  const file = data.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') throw new HttpError(400, 'PDF 파일을 첨부해 주세요.');
  if (file.size > attachmentLimit) throw new HttpError(413, 'PDF 파일은 10MB 이하여야 합니다.');
  const body = Buffer.from(await file.arrayBuffer());
  if (body.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new HttpError(400, '유효한 PDF 파일을 올려 주세요.');
  }
  const name = (file.name.replace(/[\x00-\x1F\x7F/\\]/g, '').trim().slice(0, 150) || '자료').replace(/\.pdf$/i, '') + '.pdf';
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, true, 'FOR UPDATE OF m');
    if (item.type !== 'pdf') throw new HttpError(400, 'PDF 유형의 자료에 파일을 첨부할 수 있습니다.');
    await run(
      `INSERT INTO material_files (material_id, name, body) VALUES ($1, $2, $3)
       ON CONFLICT (material_id) DO UPDATE SET name=excluded.name, body=excluded.body`,
      [id, name, body],
    );
    await run('UPDATE class_materials SET updated_at=now() WHERE id=$1', [id]);
    await record(run, classId, id, user, 'upload');
    return json({ material: await findMaterial(run, classId, id, true) });
  });
}

async function download(classId, id, canManage) {
  const { rows } = await query(
    `SELECT f.name, f.body FROM material_files f JOIN class_materials m ON m.id=f.material_id
     WHERE m.class_id=$1 AND m.id=$2 AND ($3 OR m.published)`,
    [classId, id, canManage],
  );
  const file = rows[0];
  if (!file) throw new HttpError(404, 'PDF 파일을 찾을 수 없습니다.');
  const filename = encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  return new Response(file.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="material.pdf"; filename*=UTF-8''${filename}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function importCards(request, classId, id, user) {
  const contentType = request.headers.get('content-type') || '';
  let rows;
  if (contentType.toLowerCase().startsWith('multipart/form-data')) {
    rows = await spreadsheetRows((await formData(request, 2 * 1024 * 1024 + 65536)).get('file'));
  } else {
    const { text } = object(await readJson(request, { maxBytes: 2 * 1024 * 1024 }));
    rows = parseCsv(string(text, '붙여넣은 카드 목록', 1000000, true));
  }

  const records = cardRecords(rows);
  if (!records.length) throw new HttpError(400, '가져올 카드가 없습니다.');
  if (records.some((card) => !card.front || !card.back)) {
    throw new HttpError(400, '가져올 각 행에 앞면(첫 열)과 뒷면(둘째 열)이 필요합니다.');
  }
  const incoming = normalizeCards(records);

  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, true, 'FOR UPDATE OF m');
    if (item.type !== 'cards') throw new HttpError(400, '암기카드 자료에서 가져올 수 있습니다.');
    const cards = [...item.cards, ...incoming];
    if (cards.length > cardLimit) throw new HttpError(400, `카드는 세트마다 최대 ${cardLimit}장까지 만들 수 있습니다.`);
    await run('UPDATE class_materials SET cards=$1, updated_at=now() WHERE id=$2', [JSON.stringify(cards), id]);
    await record(run, classId, id, user, 'import');
    return json({ material: await findMaterial(run, classId, id, true), imported: incoming.length });
  });
}

function progress(row) {
  return {
    cardId: row.card_id,
    repetitions: row.repetitions,
    correct: row.correct,
    streak: row.streak,
    intervalDays: row.interval_days,
    dueAt: row.due_at,
    lastReviewedAt: row.last_reviewed_at,
    mode: row.mode,
    result: row.result,
  };
}

export function nextReview(previous, result, now) {
  const good = result === 'good' || result === 'easy';
  const streak = good ? previous.streak + 1 : 0;
  const multiples = { again: 0, hard: 1.2, good: 2, easy: 3 };
  const first = { again: 0, hard: 1, good: 1, easy: 3 };
  const intervalDays = result === 'again'
    ? 0
    : Math.min(180, Math.max(first[result], Math.ceil(previous.interval_days * multiples[result])));
  const delay = result === 'again' ? 5 * 60 * 1000 : intervalDays * day;
  return { streak, intervalDays, dueAt: new Date(now.getTime() + delay), correct: previous.correct + Number(good) };
}

async function getProgress(item, user) {
  const keys = [item.id, user.id, item.cards.map((card) => card.id)];
  const [{ rows }, { rows: modes }] = await Promise.all([
    query('SELECT * FROM card_progress WHERE material_id=$1 AND student_id=$2 AND card_id=ANY($3::uuid[])', keys),
    query(
      `SELECT card_id, mode, passed, rounds FROM card_mode_results
       WHERE material_id=$1 AND student_id=$2 AND card_id=ANY($3::uuid[]) ORDER BY card_id, mode`, keys,
    ),
  ]);
  return json({ progress: rows.map(progress), modes: modes.map(modeResult) });
}

function modeResult(row) {
  return { cardId: row.card_id, mode: row.mode, passed: row.passed, rounds: row.rounds };
}

// 회차 of one card in a study family after an answer. In pass `round` of 암기, 리콜 or 스펠,
// 알아요 or a right answer finishes the card for that pass, and 모르겠어요 or a wrong one leaves
// it short of it. 복습, 매칭 and 테스트 count toward the first pass but never undo a finished one.
// A memorized card is one that finished at least one pass of 암기.
export function passRounds(previous, mode, passed, round) {
  if (!passModes.has(mode)) return passed ? Math.max(previous, 1) : previous;
  return passed ? Math.max(previous, round) : Math.min(previous, round - 1);
}

async function saveProgress(request, classId, id, user, canManage) {
  const input = object(await readJson(request));
  const cardId = uuid(input.cardId, '카드');
  const { mode, result } = input;
  const round = input.round ?? 1;
  if (!reviewModes.has(mode) || !reviewResults.has(result)) throw new HttpError(400, '학습 방식 또는 결과가 올바르지 않습니다.');
  if (!Number.isInteger(round) || round < 1 || round > 1000) throw new HttpError(400, '학습 회차가 올바르지 않습니다.');

  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, canManage, 'FOR SHARE OF m');
    if (item.type !== 'cards' || !item.cards.some((card) => card.id === cardId)) {
      throw new HttpError(404, '카드를 찾을 수 없습니다.');
    }
    const keys = [id, user.id, cardId];
    await run(
      `INSERT INTO card_progress (material_id, student_id, card_id) VALUES ($1, $2, $3)
       ON CONFLICT (material_id, student_id, card_id) DO NOTHING`, keys,
    );
    const { rows: [previous] } = await run(
      'SELECT * FROM card_progress WHERE material_id=$1 AND student_id=$2 AND card_id=$3 FOR UPDATE', keys,
    );
    const next = nextReview(previous, result, new Date());
    const { rows: [saved] } = await run(
      `UPDATE card_progress SET repetitions=repetitions+1, correct=$4, streak=$5, interval_days=$6,
       due_at=$7, last_reviewed_at=now(), mode=$8, result=$9
       WHERE material_id=$1 AND student_id=$2 AND card_id=$3 RETURNING *`,
      [...keys, next.correct, next.streak, next.intervalDays, next.dueAt, mode, result],
    );
    const family = modeFamilies[mode];
    const passed = result === 'good' || result === 'easy';
    let familyResult = null;
    if (family) {
      // The card_progress row locked above keeps answers for this card in order.
      const { rows: [before] } = await run(
        'SELECT rounds FROM card_mode_results WHERE material_id=$1 AND student_id=$2 AND card_id=$3 AND mode=$4',
        [...keys, family],
      );
      const rounds = passRounds(before?.rounds ?? 0, mode, passed, round);
      const { rows: [row] } = await run(
        `INSERT INTO card_mode_results (material_id, student_id, card_id, mode, passed, rounds) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (material_id, student_id, card_id, mode)
         DO UPDATE SET passed=excluded.passed, rounds=excluded.rounds, updated_at=now()
         RETURNING card_id, mode, passed, rounds`,
        [...keys, family, family === 'memorize' ? rounds >= 1 : passed, rounds],
      );
      familyResult = modeResult(row);
    }
    return json({ progress: progress(saved), mode: familyResult });
  });
}

// 처음부터: the learner's own passes of one study family (암기, 리콜 or 스펠) for the given cards
// start over from the first. Their review schedule and the other study families are kept.
async function resetProgress(request, classId, id, user, canManage) {
  const { family, cardIds } = object(await readJson(request));
  if (!studyFamilies.has(family)) throw new HttpError(400, '초기화할 학습을 확인해 주세요.');
  if (!Array.isArray(cardIds) || !cardIds.length || cardIds.length > cardLimit) {
    throw new HttpError(400, '초기화할 카드를 확인해 주세요.');
  }
  const ids = [...new Set(cardIds.map((cardId) => uuid(cardId, '카드')))];
  const item = await findMaterial(query, classId, id, canManage);
  if (item.type !== 'cards') throw new HttpError(404, '카드를 찾을 수 없습니다.');
  const { rowCount } = await query(
    `DELETE FROM card_mode_results WHERE material_id=$1 AND student_id=$2 AND mode=$4 AND card_id=ANY($3::uuid[])`,
    [id, user.id, ids, family],
  );
  return json({ family, cardIds: ids, reset: rowCount });
}

async function deckReport(item) {
  const cardIds = item.cards.map((card) => card.id);
  const { rows } = await query(
    `SELECT u.id, u.name, u.username, COUNT(p.card_id)::int AS reviewed,
       (COUNT(p.card_id) FILTER (WHERE p.streak>=3))::int AS mastered,
       (COUNT(p.card_id) FILTER (WHERE p.due_at<=now()))::int AS due,
       MAX(p.last_reviewed_at) AS "lastReviewedAt"
     FROM class_members cm JOIN users u ON u.id=cm.user_id
     LEFT JOIN card_progress p ON p.student_id=u.id AND p.material_id=$2 AND p.card_id=ANY($3::uuid[])
     WHERE cm.class_id=$1 AND cm.role='student' AND u.status='active'
     GROUP BY u.id, u.name, u.username ORDER BY u.name, u.id`,
    [item.classId, item.id, cardIds],
  );
  const { rows: families } = await query(
    `SELECT student_id, mode, (COUNT(*) FILTER (WHERE passed))::int AS passed
     FROM card_mode_results WHERE material_id=$1 AND card_id=ANY($2::uuid[]) GROUP BY student_id, mode`,
    [item.id, cardIds],
  );
  const passedBy = new Map();
  for (const row of families) passedBy.set(row.student_id, { ...passedBy.get(row.student_id), [row.mode]: row.passed });
  const goal = item.studyGoal;
  return json({ students: rows.map((row) => ({
    ...row, total: cardIds.length, goalMet: goal ? row.mastered >= goal.minMastered : null,
    modes: { memorize: 0, recall: 0, spell: 0, ...passedBy.get(row.id) },
  })) });
}

async function favorites(item, user) {
  const { rows } = await query(
    `SELECT card_id FROM card_favorites WHERE material_id=$1 AND student_id=$2 AND card_id=ANY($3::uuid[])
     ORDER BY created_at, card_id`,
    [item.id, user.id, item.cards.map((card) => card.id)],
  );
  return json({ favorites: rows.map((row) => row.card_id) });
}

async function favorite(request, classId, id, cardId, user, canManage) {
  const { starred } = object(await readJson(request));
  if (typeof starred !== 'boolean') throw new HttpError(400, '즐겨찾기 설정을 확인해 주세요.');
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, canManage, 'FOR SHARE OF m');
    if (item.type !== 'cards' || !item.cards.some((card) => card.id === cardId)) {
      throw new HttpError(404, '카드를 찾을 수 없습니다.');
    }
    const keys = [id, user.id, cardId];
    if (starred) {
      await run(
        `INSERT INTO card_favorites (material_id, student_id, card_id) VALUES ($1, $2, $3)
         ON CONFLICT (material_id, student_id, card_id) DO NOTHING`, keys,
      );
    } else {
      await run('DELETE FROM card_favorites WHERE material_id=$1 AND student_id=$2 AND card_id=$3', keys);
    }
    return json({ cardId, starred });
  });
}

function session(row) {
  return {
    id: row.id,
    mode: row.mode,
    correct: row.correct,
    total: row.total,
    durationSeconds: row.duration_seconds,
    durationMs: row.duration_ms ?? null,
    limitSeconds: row.limit_seconds,
    completedAt: row.completed_at,
  };
}

// Tests and matching games are listed apart so a run of quick games never pushes
// test scores out of the history. Match records are compared per board size.
async function studyHistory(item, user) {
  const keys = [item.id, user.id];
  const [{ rows }, { rows: recent }, { rows: best }] = await Promise.all([
    query(
      `SELECT * FROM card_study_sessions WHERE material_id=$1 AND student_id=$2 AND mode <> 'match'
       ORDER BY completed_at DESC, id DESC LIMIT 50`, keys,
    ),
    query(
      `SELECT * FROM card_study_sessions WHERE material_id=$1 AND student_id=$2 AND mode = 'match'
       ORDER BY completed_at DESC, id DESC LIMIT 10`, keys,
    ),
    query(
      `SELECT DISTINCT ON (total) * FROM card_study_sessions WHERE material_id=$1 AND student_id=$2 AND mode = 'match'
       ORDER BY total, duration_ms, completed_at, id`, keys,
    ),
  ]);
  return json({ sessions: rows.map(session), matches: { recent: recent.map(session), best: best.map(session) } });
}

function scoreMatch(cards, cardIds) {
  if (!Array.isArray(cardIds) || cardIds.length < 2 || cardIds.length > cardLimit) {
    throw new HttpError(400, '게임에 사용한 카드를 확인해 주세요.');
  }
  const known = new Set(cards.map((card) => card.id));
  const used = new Set(cardIds.map((value) => uuid(value, '카드')));
  if (used.size !== cardIds.length) throw new HttpError(400, '게임에 같은 카드가 두 번 들어 있습니다.');
  for (const id of used) {
    if (!known.has(id)) throw new HttpError(409, '게임이 진행되는 동안 카드 목록이 바뀌었습니다.');
  }
  return { correct: used.size, total: used.size };
}

function scorePractice(cards, answers, answerSide = 'back') {
  if (!Array.isArray(answers) || !answers.length || answers.length > cardLimit) {
    throw new HttpError(400, '테스트 답안을 확인해 주세요.');
  }
  if (!['front', 'back'].includes(answerSide)) throw new HttpError(400, '답할 면이 올바르지 않습니다.');
  const expected = new Map(cards.map((card) => [card.id, answerSide === 'front' ? card.front : card.back]));
  let correct = 0;
  for (const entry of answers) {
    const { cardId, answer } = object(entry);
    const id = uuid(cardId, '카드');
    if (!expected.has(id)) throw new HttpError(409, '테스트가 진행되는 동안 카드 목록이 바뀌었습니다.');
    if (typeof answer !== 'string') throw new HttpError(400, '테스트 답안을 확인해 주세요.');
    if (answerMatches(string(answer, '테스트 답안', 4000), expected.get(id))) correct += 1;
    expected.delete(id);
  }
  return { correct, total: answers.length };
}

async function saveSession(request, classId, id, user, canManage) {
  const input = object(await readJson(request, { maxBytes: 8 * 1024 * 1024 }));
  const sessionId = uuid(input.id, '학습 기록');
  if (!['test', 'timed-test', 'match'].includes(input.mode)) throw new HttpError(400, '테스트 방식이 올바르지 않습니다.');
  const match = input.mode === 'match';
  const durationMs = match ? integer(input.durationMs, '게임 기록', 0, 86400000) : null;
  const duration = match ? Math.round(durationMs / 1000)
    : input.durationSeconds == null ? null : integer(input.durationSeconds, '학습 시간', 0, 86400);
  const limit = match || input.limitSeconds == null ? null : integer(input.limitSeconds, '시간 제한', 1, 86400);
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, canManage, 'FOR SHARE OF m');
    if (item.type !== 'cards') throw new HttpError(404, '암기카드를 찾을 수 없습니다.');
    const keys = [id, user.id, sessionId];
    const findExisting = () => run(
      'SELECT * FROM card_study_sessions WHERE material_id=$1 AND student_id=$2 AND id=$3', keys,
    );
    const { rows: [prior] } = await findExisting();
    if (prior) return json({ session: session(prior) });

    const { correct, total } = match ? scoreMatch(item.cards, input.cardIds)
      : scorePractice(item.cards, input.answers, input.answerSide ?? 'back');
    const { rows: [created] } = await run(
      `INSERT INTO card_study_sessions
       (material_id, student_id, id, mode, correct, total, duration_seconds, limit_seconds, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (material_id, student_id, id) DO NOTHING RETURNING *`,
      [...keys, input.mode, correct, total, duration, limit, durationMs],
    );
    if (created) return json({ session: session(created) }, 201);

    const { rows: [existing] } = await findExisting();
    return json({ session: session(existing) });
  });
}

function submission(row) {
  return {
    studentId: row.student_id,
    name: row.name,
    username: row.username,
    content: row.content,
    submittedAt: row.submitted_at,
    score: row.score,
    feedback: row.feedback,
    gradedAt: row.graded_at,
  };
}

async function submissionList(item, user, canManage) {
  const { rows } = await query(
    `SELECT s.*, u.name, u.username FROM assignment_submissions s JOIN users u ON u.id=s.student_id
     WHERE s.material_id=$1 AND ($2 OR s.student_id=$3) ORDER BY s.submitted_at DESC, s.student_id`,
    [item.id, canManage, user.id],
  );
  return json({ submissions: rows.map(submission) });
}

async function submit(request, classId, id, user) {
  const { content } = object(await readJson(request));
  const answer = string(content, '제출 내용', 50000, true);
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, false, 'FOR SHARE OF m');
    if (item.type !== 'assignment') throw new HttpError(404, '과제를 찾을 수 없습니다.');
    if (item.dueAt && !item.allowLate && Date.now() > new Date(item.dueAt).getTime()) {
      throw new HttpError(409, '제출 기한이 지났습니다.');
    }
    const { rows } = await run(
      `INSERT INTO assignment_submissions (material_id, student_id, content) VALUES ($1, $2, $3)
       ON CONFLICT (material_id, student_id) DO UPDATE SET content=excluded.content, submitted_at=now()
       WHERE assignment_submissions.graded_at IS NULL RETURNING *`, [id, user.id, answer],
    );
    if (!rows.length) throw new HttpError(409, '채점이 끝난 과제는 다시 제출할 수 없습니다.');
    return json({ submission: submission({ ...rows[0], name: user.name, username: user.username }) });
  });
}

async function grade(request, classId, id, studentId, user) {
  const { score, feedback } = object(await readJson(request));
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const item = await findMaterial(run, classId, id, true, 'FOR SHARE OF m');
    if (item.type !== 'assignment') throw new HttpError(404, '과제를 찾을 수 없습니다.');
    const { rows } = await run(
      `UPDATE assignment_submissions s SET score=$3, feedback=$4, graded_at=now(), graded_by=$5
       FROM users u WHERE s.material_id=$1 AND s.student_id=$2 AND u.id=s.student_id
       RETURNING s.*, u.name, u.username`,
      [id, studentId, decimal(score, '점수', 0, item.points), string(feedback, '피드백', 5000), user.id],
    );
    if (!rows.length) throw new HttpError(404, '과제 제출을 찾을 수 없습니다.');
    return json({ submission: submission(rows[0]) });
  });
}

// A question to the AI helper about a material the asker can see. For an assignment the AI also
// reads the asker's own submission and its grade; a PDF's file is read only when the AI can take it.
async function askAssistant(request, classId, id, user, canManage) {
  const item = await findMaterial(query, classId, id, canManage);
  let own = null;
  if (item.type === 'assignment') {
    const { rows: [row] } = await query('SELECT * FROM assignment_submissions WHERE material_id=$1 AND student_id=$2', [id, user.id]);
    own = row ? submission(row) : null;
  }
  const readFile = async () => (await query('SELECT name, body FROM material_files WHERE material_id=$1', [id])).rows[0] ?? null;
  return answerMaterial(request, user, item, { submission: own, readFile });
}

export async function routes(ctx, parts) {
  const [scope, rawClassId, section, rawId, action, extra] = parts;
  // 내 클래스: live quizzes open now in the person's classes.
  if (scope === 'live-rooms' && parts.length === 1) {
    if (ctx.request.method !== 'GET') throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
    return json({ rooms: await openLiveRooms(ctx.user ?? await requireUser(ctx.request)) });
  }
  if (scope !== 'classes' || section !== 'materials') return;
  if (parts.length > 6) throw new HttpError(404, '자료 기능을 찾을 수 없습니다.');

  const classId = uuid(rawClassId, '클래스');
  const user = ctx.user ?? await requireUser(ctx.request);
  const { request } = ctx;
  const method = request.method;
  const learningAction = ['progress', 'favorites', 'sessions', 'live', 'assistant'].includes(action) || (action === 'submissions' && !extra) || rawId === 'news';
  const teacher = (method !== 'GET' && !learningAction) || action === 'report';
  const { canManage } = await requireClass(user, classId, { teacher });

  if (!rawId) {
    if (method === 'GET') return listMaterials(classId, ctx.user ? null : user, canManage);
    if (method === 'POST') {
      await rateLimitStorage(user.id);
      return writeMaterial(request, classId, null, user);
    }
    throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
  }

  // 순서 바꾸기: the teacher's order of the class's materials, which students see too.
  if (rawId === 'order' && !action) {
    if (method !== 'PUT') throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
    return saveOrder(request, 'materials', classId);
  }

  // 새 자료: what is new in the class for this person, and 모두 읽음.
  if (rawId === 'news' && !extra) {
    if (ctx.user) throw new HttpError(404, '자료 기능을 찾을 수 없습니다.');
    if (method === 'GET' && !action) return json(await classNews(classId, user.id));
    if (method === 'POST' && action === 'read') {
      await markClassRead(classId, user.id);
      return json({ count: 0, materials: [] });
    }
    throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
  }

  const id = uuid(rawId, '자료');
  // Edits can contain newly uploaded card images, so charge them to the same write window.
  const storesContent = (!action && method === 'PATCH') || (method === 'POST' && (
    (!extra && ['duplicate', 'upload', 'live'].includes(action)) ||
    (action === 'cards' && extra === 'import')
  ));
  if (canManage && storesContent) await rateLimitStorage(user.id);
  if (action === 'live') return cardLiveRoutes({ request, user, classId, id, canManage }, extra);
  if (!action) {
    if (method === 'GET') {
      const item = await findMaterial(query, classId, id, canManage);
      // Opening a material is reading it: it is no longer new to this person.
      if (item.published && !ctx.user) await markRead(query, [id], user.id);
      return json({ material: item });
    }
    if (method === 'PATCH') return writeMaterial(request, classId, id, user);
    if (method === 'DELETE') return remove(classId, id, user);
  }
  // The AI helper is for people in the class, not for MCP tokens.
  if (action === 'assistant' && method === 'POST' && !extra && !ctx.user) return askAssistant(request, classId, id, user, canManage);
  // The asker's earlier conversations about this material and its cards; DELETE ?card= (or none,
  // for the material itself) clears one from their chat.
  if (action === 'assistant' && ['GET', 'DELETE'].includes(method) && !extra && !ctx.user) {
    const item = await findMaterial(query, classId, id, canManage);
    if (method === 'GET') return json({ threads: await materialHistory(user, item) });
    const card = new URL(request.url).searchParams.get('card');
    if (card !== null && !item.cards?.some((entry) => entry.id === card)) throw new HttpError(404, '카드를 찾을 수 없습니다.');
    await clearHistory(user, 'material', id, card ?? '');
    return json({ cleared: true });
  }
  if (action === 'publish' && method === 'POST' && !extra) return publish(request, classId, id, user);
  if (action === 'duplicate' && method === 'POST' && !extra) return duplicate(request, classId, id, user);
  if (action === 'upload' && method === 'POST' && !extra) return upload(request, classId, id, user);
  if (action === 'file' && method === 'GET' && !extra) return download(classId, id, canManage);
  if (action === 'cards' && extra === 'import' && method === 'POST') return importCards(request, classId, id, user);
  if (action === 'progress' && method === 'POST' && !extra) return saveProgress(request, classId, id, user, canManage);
  if (action === 'progress' && method === 'POST' && extra === 'reset') return resetProgress(request, classId, id, user, canManage);
  if (action === 'favorites' && method === 'PUT' && extra) {
    return favorite(request, classId, id, uuid(extra, '카드'), user, canManage);
  }
  if (action === 'sessions' && method === 'POST' && !extra) return saveSession(request, classId, id, user, canManage);
  if (action === 'submissions' && method === 'POST' && !extra) return submit(request, classId, id, user);
  if (action === 'submissions' && method === 'PATCH' && extra) return grade(request, classId, id, uuid(extra, '학생'), user);
  if (method === 'GET' && !extra) {
    const item = await findMaterial(query, classId, id, canManage);
    if (item.type === 'cards' && action === 'progress') return getProgress(item, user);
    if (item.type === 'cards' && action === 'report') return deckReport(item);
    if (item.type === 'cards' && action === 'favorites') return favorites(item, user);
    if (item.type === 'cards' && action === 'sessions') return studyHistory(item, user);
    if (item.type === 'assignment' && action === 'submissions') return submissionList(item, user, canManage);
  }
  throw new HttpError(404, '자료 기능을 찾을 수 없습니다.');
}
