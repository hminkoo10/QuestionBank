import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;

test('admin learning history reports one learner’s records across activity types', { skip: !database }, async (t) => {
  const schema = 'admin_learning_test_' + randomUUID().replaceAll('-', '');
  const control = new pg.Pool({ connectionString: database });
  await control.query('CREATE SCHEMA ' + schema);
  const scoped = new URL(database);
  scoped.searchParams.set('options', '-c search_path=' + schema);
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = scoped.href;
  const { getPool, query } = await import('../lib/db.js');
  const { GET } = await import('../app/api/[...parts]/route.js');

  async function actor(name, role = 'user') {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    await query("INSERT INTO users (id, username, name, role, password_hash, status) VALUES ($1,$2,$3,$4,'unused','active')",
      [id, id, name, role]);
    await query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,now() + interval '1 hour')", [hash, id]);
    return { id, cookie: 'qb_session=' + token };
  }

  async function read(viewer, learnerId, filters = {}, status = 200) {
    const parts = ['admin', 'users', learnerId, 'learning'];
    const url = 'https://qbank.test/api/' + parts.join('/') + '?' + new URLSearchParams(filters);
    const headers = viewer ? { cookie: viewer.cookie } : {};
    const response = await GET(new Request(url, { headers }), { params: Promise.resolve({ parts }) });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return body;
  }

  try {
    const migrations = new URL('../db/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(name => /^\d+-.+\.sql$/.test(name)).sort()) {
      await query(await readFile(new URL(file, migrations), 'utf8'));
    }

    const administrator = await actor('관리자', 'admin');
    const teacher = await actor('선생님');
    const learner = await actor('대상 학생');
    const classmate = await actor('다른 학생');
    const currentClass = randomUUID();
    const formerClass = randomUUID();
    const emptyClass = randomUUID();
    const unrelatedClass = randomUUID();
    await query(`INSERT INTO classes (id, name) VALUES
      ($1,'현재 교실'), ($2,'이전 교실'), ($3,'새 교실'), ($4,'다른 교실')`,
    [currentClass, formerClass, emptyClass, unrelatedClass]);
    await query(`INSERT INTO class_members (class_id, user_id, role) VALUES
      ($1,$2,'owner'), ($1,$3,'student'), ($4,$3,'student'), ($1,$5,'student'), ($6,$5,'student')`,
    [currentClass, teacher.id, learner.id, emptyClass, classmate.id, unrelatedClass]);

    await t.test('requires site administration and validates filters', async () => {
      await read(null, learner.id, {}, 401);
      await read(teacher, learner.id, {}, 403);
      await read(learner, learner.id, {}, 403);
      await read(administrator, randomUUID(), {}, 404);
      await read(administrator, learner.id, { kind: 'invalid' }, 400);
      await read(administrator, learner.id, { classId: 'not-a-uuid' }, 400);
      await read(administrator, learner.id, { page: '0' }, 400);
      await read(administrator, learner.id, { limit: '51' }, 400);
    });

    const examId = randomUUID();
    const gradedExam = randomUUID();
    const pendingExam = randomUUID();
    const original = JSON.stringify({ title: '시험의 이전 판', questions: [{ id: 'q1', points: 2.5 }, { id: 'q2', points: 5 }] });
    const revised = JSON.stringify({ title: '시험의 새 판', questions: [{ id: 'q1', points: 2.5 }, { id: 'q3', points: 4 }] });
    await query('INSERT INTO exams (id, class_id, author_id, draft, current_version, published_at) VALUES ($1,$2,$3,$4,2,now())',
      [examId, currentClass, teacher.id, revised]);
    await query('INSERT INTO exam_versions (exam_id, version, content) VALUES ($1,1,$2),($1,2,$3)', [examId, original, revised]);
    await query(`INSERT INTO exam_attempts (id, exam_id, exam_version, user_id, started_at, submitted_at, status, layout, answers, grades)
      VALUES ($1,$3,1,$4,'2026-11-09T09:00:00Z','2026-11-09T10:00:00Z','graded','{}','{"q1":"private exam answer"}','{"q1":{"score":0},"q2":{"score":0}}'),
             ($2,$3,2,$4,'2026-11-08T09:00:00Z','2026-11-08T10:00:00Z','submitted','{}','{}','{"q1":{"score":0}}'),
             (gen_random_uuid(),$3,2,$5,'2026-11-11T09:00:00Z','2026-11-11T10:00:00Z','graded','{}','{}','{"q1":{"score":2.5},"q3":{"score":4}}')`,
    [gradedExam, pendingExam, examId, learner.id, classmate.id]);

    const deck = randomUUID();
    const firstCard = randomUUID();
    const secondCard = randomUUID();
    const removedCard = randomUUID();
    const gradedAssignment = randomUUID();
    const pendingAssignment = randomUUID();
    await query(`INSERT INTO class_materials (id, class_id, type, title, cards, points, published) VALUES
      ($1,$2,'cards','남아 있는 단어장',$6,100,true),
      ($3,$5,'assignment','채점된 과제','[]',12.5,true),
      ($4,$2,'assignment','채점 대기 과제','[]',8,true)`,
    [deck, formerClass, gradedAssignment, pendingAssignment, currentClass, JSON.stringify([
      { id: firstCard, front: 'ocean', back: '바다' },
      { id: secondCard, front: 'forest', back: '숲' },
    ])]);
    await query(`INSERT INTO card_progress (material_id, student_id, card_id, repetitions, correct, streak, last_reviewed_at)
      VALUES ($1,$2,$4,4,3,3,'2026-11-07T10:00:00Z'), ($1,$2,$5,2,1,1,'2026-11-06T10:00:00Z'),
             ($1,$3,$4,20,20,20,'2026-11-12T10:00:00Z'), ($1,$2,$6,20,20,20,'2026-11-12T10:00:00Z')`,
    [deck, learner.id, classmate.id, firstCard, secondCard, removedCard]);
    await query(`INSERT INTO card_mode_results (material_id, student_id, card_id, mode, passed) VALUES
      ($1,$2,$4,'memorize',true), ($1,$2,$4,'recall',true), ($1,$2,$5,'recall',false),
      ($1,$2,$4,'spell',false), ($1,$3,$4,'spell',true), ($1,$3,$5,'recall',true), ($1,$2,$6,'spell',true)`,
    [deck, learner.id, classmate.id, firstCard, secondCard, removedCard]);

    const testSession = randomUUID();
    const matchSession = randomUUID();
    await query(`INSERT INTO card_study_sessions (id, material_id, student_id, mode, correct, total, duration_seconds, duration_ms, limit_seconds, completed_at)
      VALUES ($1,$3,$4,'test',0,2,60,NULL,60,'2026-11-06T10:00:00Z'),
             ($2,$3,$4,'match',2,2,1,1250,NULL,'2026-11-06T10:00:00Z'),
             (gen_random_uuid(),$3,$5,'test',2,2,30,NULL,60,'2026-11-12T10:00:00Z')`,
    [testSession, matchSession, deck, learner.id, classmate.id]);
    await query(`INSERT INTO assignment_submissions (material_id, student_id, content, submitted_at, score, graded_at, graded_by)
      VALUES ($1,$3,'private assignment response','2026-11-03T10:00:00Z',0,'2026-11-05T10:00:00Z',$5),
             ($2,$3,'pending assignment response','2026-11-04T10:00:00Z',NULL,NULL,NULL),
             ($1,$4,'other submission','2026-11-12T10:00:00Z',12.5,'2026-11-13T10:00:00Z',$5)`,
    [gradedAssignment, pendingAssignment, learner.id, classmate.id, teacher.id]);

    const endedRoom = randomUUID();
    const openRoom = randomUUID();
    const joinedRoom = randomUUID();
    const liveQuestions = JSON.stringify([{ cardId: firstCard, choices: [firstCard, secondCard] }]);
    await query(`INSERT INTO card_live_rooms (id, material_id, created_by, phase, questions, seconds_per_question, question_index, ended_at)
      VALUES ($1,$4,$5,'ended',$6,20,0,'2026-11-03T10:00:00Z'), ($2,$4,$5,'question',$6,20,0,NULL),
             ($3,$4,$5,'ended',$6,20,0,'2026-11-10T10:00:00Z')`,
    [endedRoom, openRoom, joinedRoom, deck, teacher.id, liveQuestions]);
    await query(`INSERT INTO card_live_participants (room_id, user_id, joined_at) VALUES
      ($1,$4,'2026-11-03T09:00:00Z'), ($1,$5,'2026-11-03T09:00:00Z'),
      ($2,$4,'2026-11-02T09:00:00Z'), ($3,$4,'2026-11-10T09:00:00Z')`,
    [endedRoom, openRoom, joinedRoom, learner.id, classmate.id]);
    await query(`INSERT INTO card_live_cards (room_id, id, front, back) VALUES
      ($1,$3,'ocean','바다'), ($1,$4,'forest','숲'), ($2,$3,'ocean','바다'), ($2,$4,'forest','숲')`,
    [endedRoom, openRoom, firstCard, secondCard]);
    await query(`INSERT INTO card_live_answers (room_id, question_index, user_id, choice_id, correct, points, answered_at)
      VALUES ($1,0,$3,$6,false,0,'2026-11-03T09:30:00Z'),
             ($1,0,$4,$5,true,200,'2026-11-03T09:35:00Z'),
             ($2,0,$3,$5,true,175,'2026-11-02T10:00:00Z')`,
    [endedRoom, openRoom, learner.id, classmate.id, firstCard, secondCard]);

    await t.test('covers real activity, former classes, and zero and pending scores', async () => {
      const { items, classes, page, hasMore } = await read(administrator, learner.id);
      assert.equal(page, 1);
      assert.equal(hasMore, false);
      assert.deepEqual(new Set(classes.map(item => item.id)), new Set([currentClass, formerClass, emptyClass]));
      assert.deepEqual(items.map(item => item.kind), ['exams', 'exams', 'cards', 'quizzes', 'quizzes', 'assignments', 'assignments', 'live', 'live']);
      assert.ok(items.every(item => typeof item.title === 'string' && Number.isFinite(Date.parse(item.occurredAt))));
      const [graded, pending, progress] = items;
      assert.deepEqual([graded.id, graded.examId, graded.title, graded.status, graded.score, graded.maxScore],
        [gradedExam, examId, '시험의 이전 판', 'graded', 0, 7.5]);
      assert.deepEqual([pending.id, pending.title, pending.status, pending.score], [pendingExam, '시험의 새 판', 'submitted', null]);
      assert.deepEqual([progress.title, progress.classId, progress.className, progress.reviewedCards, progress.totalCards, progress.masteredCards, progress.repetitions, progress.correct],
        ['남아 있는 단어장', formerClass, '이전 교실', 2, 2, 1, 6, 4]);
      assert.deepEqual([progress.memorize, progress.recall, progress.spell], [1, 1, 0]);
      const item = id => items.find(entry => entry.id === id);
      assert.deepEqual([item(testSession).mode, item(testSession).correct, item(testSession).total, item(testSession).durationSeconds, item(testSession).limitSeconds],
        ['test', 0, 2, 60, 60]);
      assert.deepEqual([item(matchSession).mode, item(matchSession).durationMs], ['match', 1250]);
      assert.deepEqual([item(gradedAssignment).status, item(gradedAssignment).score, item(gradedAssignment).maxScore], ['graded', 0, 12.5]);
      assert.deepEqual([item(pendingAssignment).status, item(pendingAssignment).score], ['submitted', null]);
      assert.deepEqual([item(endedRoom).status, item(endedRoom).answered, item(endedRoom).correct, item(endedRoom).total, item(endedRoom).score],
        ['ended', 1, 0, 1, 0]);
      assert.deepEqual([item(openRoom).status, item(openRoom).answered, item(openRoom).correct, item(openRoom).score],
        ['in_progress', 1, 1, 175]);
      assert.doesNotMatch(JSON.stringify(items), /private exam answer|private assignment response|other submission/);
    });

    await t.test('combines class and type filters, orders ties, and isolates accounts', async () => {
      const filtered = await read(administrator, learner.id, { kind: 'assignments', classId: formerClass });
      assert.deepEqual(filtered.items.map(item => item.id), [pendingAssignment]);
      const current = await read(administrator, learner.id, { classId: currentClass });
      assert.deepEqual(current.items.map(item => item.id), [gradedExam, pendingExam, gradedAssignment]);
      assert.deepEqual((await read(administrator, learner.id, { classId: unrelatedClass })).items, []);
      assert.deepEqual((await read(administrator, teacher.id)).items, []);

      const full = await read(administrator, learner.id);
      const first = await read(administrator, learner.id, { limit: '4' });
      const second = await read(administrator, learner.id, { page: '2', limit: '4' });
      const third = await read(administrator, learner.id, { page: '3', limit: '4' });
      assert.deepEqual([first.page, second.page, third.page], [1, 2, 3]);
      assert.deepEqual([first.hasMore, second.hasMore, third.hasMore], [true, true, false]);
      assert.deepEqual([...first.items, ...second.items, ...third.items], full.items);
    });
  } finally {
    await getPool().end();
    await control.query('DROP SCHEMA ' + schema + ' CASCADE');
    await control.end();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
