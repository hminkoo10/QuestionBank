import { HttpError, json, query } from './db.js';

const uuidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const currentCard = alias => `m.cards @> jsonb_build_array(jsonb_build_object('id', ${alias}.card_id))`;
const reviewed = `p.repetitions > 0 AND p.last_reviewed_at IS NOT NULL AND ${currentCard('p')}`;

// Build the timeline from small rows first. Score calculations and card mode totals are done
// only for the selected page, without returning answers, notes, or feedback.
const records = {
  exams: {
    source: `SELECT a.id, a.exam_id AS resource_id, e.class_id, COALESCE(a.submitted_at, a.started_at) AS occurred_at
      FROM exam_attempts a JOIN exams e ON e.id = a.exam_id WHERE a.user_id = $1`,
    details: `SELECT p.*, jsonb_build_object(
        'title', COALESCE(v.content->>'title', '시험'), 'examId', a.exam_id, 'status', a.status,
        'startedAt', a.started_at, 'expiresAt', a.expires_at, 'submittedAt', a.submitted_at,
        'score', CASE WHEN a.status = 'graded' THEN ROUND(COALESCE((
          SELECT SUM((grade.value->>'score')::numeric) FROM jsonb_each(a.grades) grade
          WHERE jsonb_typeof(grade.value->'score') = 'number'
        ), 0), 2) ELSE NULL END,
        'maxScore', ROUND(COALESCE((
          SELECT SUM((question.value->>'points')::numeric)
          FROM jsonb_array_elements(COALESCE(v.content->'questions', '[]'::jsonb)) question
          WHERE jsonb_typeof(question.value->'points') = 'number'
        ), 0), 2)
      ) AS data
      FROM page p JOIN exam_attempts a ON a.id = p.id
      JOIN exam_versions v ON v.exam_id = a.exam_id AND v.version = a.exam_version
      WHERE p.kind = 'exams'`,
  },
  cards: {
    source: `SELECT p.material_id AS id, p.material_id AS resource_id, m.class_id, MAX(p.last_reviewed_at) AS occurred_at
      FROM card_progress p JOIN class_materials m ON m.id = p.material_id
      WHERE p.student_id = $1 AND ${reviewed} GROUP BY p.material_id, m.class_id`,
    details: `SELECT pg.*, jsonb_build_object(
        'title', m.title, 'materialId', m.id, 'totalCards', jsonb_array_length(m.cards),
        'reviewedCards', progress.reviewed, 'masteredCards', progress.mastered,
        'repetitions', progress.repetitions, 'correct', progress.correct,
        'memorize', modes.memorize, 'recall', modes.recall, 'spell', modes.spell
      ) AS data
      FROM page pg JOIN class_materials m ON m.id = pg.resource_id
      CROSS JOIN LATERAL (
        SELECT COUNT(*) AS reviewed, COUNT(*) FILTER (WHERE p.streak >= 3) AS mastered,
          SUM(p.repetitions) AS repetitions, SUM(p.correct) AS correct
        FROM card_progress p
        WHERE p.student_id = $1 AND p.material_id = m.id AND ${reviewed}
      ) progress
      CROSS JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE mode = 'memorize') AS memorize,
          COUNT(*) FILTER (WHERE mode = 'recall') AS recall,
          COUNT(*) FILTER (WHERE mode = 'spell') AS spell
        FROM card_mode_results d WHERE d.student_id = $1 AND d.material_id = m.id AND d.passed AND ${currentCard('d')}
      ) modes
      WHERE pg.kind = 'cards'`,
  },
  quizzes: {
    source: `SELECT s.id, s.material_id AS resource_id, m.class_id, s.completed_at AS occurred_at
      FROM card_study_sessions s JOIN class_materials m ON m.id = s.material_id WHERE s.student_id = $1`,
    details: `SELECT p.*, jsonb_build_object(
        'title', m.title, 'materialId', m.id, 'mode', s.mode, 'correct', s.correct, 'total', s.total,
        'durationSeconds', s.duration_seconds, 'durationMs', s.duration_ms, 'limitSeconds', s.limit_seconds
      ) AS data
      FROM page p JOIN card_study_sessions s ON s.id = p.id AND s.material_id = p.resource_id AND s.student_id = $1
      JOIN class_materials m ON m.id = p.resource_id WHERE p.kind = 'quizzes'`,
  },
  assignments: {
    source: `SELECT s.material_id AS id, s.material_id AS resource_id, m.class_id,
        COALESCE(s.graded_at, s.submitted_at) AS occurred_at
      FROM assignment_submissions s JOIN class_materials m ON m.id = s.material_id WHERE s.student_id = $1`,
    details: `SELECT p.*, jsonb_build_object(
        'title', m.title, 'materialId', m.id,
        'status', CASE WHEN s.graded_at IS NULL THEN 'submitted' ELSE 'graded' END,
        'score', CASE WHEN s.graded_at IS NULL THEN NULL ELSE s.score END, 'maxScore', m.points,
        'submittedAt', s.submitted_at, 'gradedAt', s.graded_at
      ) AS data
      FROM page p JOIN assignment_submissions s ON s.material_id = p.resource_id AND s.student_id = $1
      JOIN class_materials m ON m.id = p.resource_id WHERE p.kind = 'assignments'`,
  },
  live: {
    source: `SELECT r.id, r.material_id AS resource_id, m.class_id, latest.occurred_at
      FROM card_live_participants p JOIN card_live_rooms r ON r.id = p.room_id
      JOIN class_materials m ON m.id = r.material_id
      CROSS JOIN LATERAL (
        SELECT MAX(a.answered_at) AS occurred_at FROM card_live_answers a
        WHERE a.room_id = p.room_id AND a.user_id = p.user_id
      ) latest
      WHERE p.user_id = $1 AND latest.occurred_at IS NOT NULL`,
    details: `SELECT p.*, jsonb_build_object(
        'title', m.title, 'materialId', m.id, 'phase', r.phase,
        'status', CASE WHEN r.phase = 'ended' THEN 'ended' ELSE 'in_progress' END,
        'answered', answers.answered, 'correct', answers.correct, 'score', answers.score,
        'total', jsonb_array_length(r.questions), 'joinedAt', member.joined_at, 'endedAt', r.ended_at
      ) AS data
      FROM page p JOIN card_live_rooms r ON r.id = p.id JOIN class_materials m ON m.id = p.resource_id
      JOIN card_live_participants member ON member.room_id = r.id AND member.user_id = $1
      CROSS JOIN LATERAL (
        SELECT COUNT(*) AS answered, COUNT(*) FILTER (WHERE correct) AS correct, SUM(points) AS score
        FROM card_live_answers WHERE room_id = r.id AND user_id = $1
      ) answers
      WHERE p.kind = 'live'`,
  },
};

const kinds = Object.keys(records);

function timeline(selected) {
  return selected.map(kind => `SELECT '${kind}' AS kind, item.* FROM (${records[kind].source}) item`).join('\nUNION ALL\n');
}

function positiveInteger(rawValue, fallback, maximum = Number.MAX_SAFE_INTEGER) {
  if (rawValue === null) return fallback;
  const value = Number(rawValue);
  if (!/^\d+$/.test(rawValue) || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new HttpError(400, '페이지 또는 조회 개수를 확인해 주세요.');
  }
  return value;
}

export async function adminLearning(request, userId) {
  const params = new URL(request.url).searchParams;
  const kind = params.get('kind') ?? 'all';
  const classId = params.get('classId');
  const page = positiveInteger(params.get('page'), 1);
  const limit = positiveInteger(params.get('limit'), 20, 50);
  const offset = (page - 1) * limit;
  if (kind !== 'all' && !Object.hasOwn(records, kind)) throw new HttpError(400, '학습 기록 유형을 확인해 주세요.');
  if (classId !== null && !uuidPattern.test(classId)) throw new HttpError(400, '클래스 식별자를 확인해 주세요.');
  if (!Number.isSafeInteger(offset)) throw new HttpError(400, '페이지를 확인해 주세요.');

  const account = await query('SELECT id FROM users WHERE id = $1', [userId]);
  if (!account.rowCount) throw new HttpError(404, '계정을 찾을 수 없습니다.');

  const selected = kind === 'all' ? kinds : [kind];
  const [result, classes] = await Promise.all([
    query(
      `WITH page AS MATERIALIZED (
         SELECT * FROM (${timeline(selected)}) records
         WHERE ($2::uuid IS NULL OR class_id = $2)
         ORDER BY occurred_at DESC, kind, id DESC, resource_id DESC LIMIT $3 OFFSET $4
       ), details AS (${selected.map(key => records[key].details).join('\nUNION ALL\n')})
       SELECT p.kind, p.id, p.class_id AS "classId", c.name AS "className", p.occurred_at AS "occurredAt", p.data
       FROM details p JOIN classes c ON c.id = p.class_id
       ORDER BY p.occurred_at DESC, p.kind, p.id DESC, p.resource_id DESC`,
      [userId, classId, limit + 1, offset],
    ),
    page === 1 ? query(
      `SELECT c.id, c.name FROM classes c WHERE c.id IN (
         SELECT class_id FROM class_members WHERE user_id = $1 AND role = 'student'
         UNION
         SELECT class_id FROM (${timeline(kinds)}) activity
       ) ORDER BY c.name, c.id`,
      [userId],
    ) : null,
  ]);

  return json({
    items: result.rows.slice(0, limit).map(({ data, ...item }) => ({ ...item, ...data })),
    page,
    hasMore: result.rows.length > limit,
    ...(classes ? { classes: classes.rows } : {}),
  });
}
