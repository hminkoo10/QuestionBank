import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { parseCsv } from '../lib/material-import.js';
import { nextReview, passRounds } from '../lib/materials.js';

test('card data import reads quoted commas, escaped quotes, and multiline fields', () => {
  assert.deepEqual(
    parseCsv('\uFEFF앞면,뒷면\r\n"apple, pear","사과\n배"\r\nquote,"he said ""hi"""'),
    [['앞면', '뒷면'], ['apple, pear', '사과\n배'], ['quote', 'he said "hi"']],
  );
  assert.deepEqual(parseCsv('"new\tterm"\t새 용어'), [['new\tterm', '새 용어']]);
  assert.throws(() => parseCsv('"unterminated'), /따옴표/);
});

test('review intervals advance after success and reset after a missed card', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const previous = { correct: 3, streak: 2, interval_days: 4 };
  assert.deepEqual(nextReview(previous, 'good', now), {
    correct: 4, streak: 3, intervalDays: 8, dueAt: new Date('2026-12-10T12:00:00Z'),
  });
  assert.deepEqual(nextReview(previous, 'again', now), {
    correct: 3, streak: 0, intervalDays: 0, dueAt: new Date('2026-12-02T12:05:00Z'),
  });
});

test('회차 per card: a right answer finishes the 회차, a miss only falls short of it, 복습·매칭·테스트 never undo one', () => {
  assert.equal(passRounds(0, 'flip', true, 1), 1);
  assert.equal(passRounds(0, 'flip', false, 1), 0);
  assert.equal(passRounds(1, 'flip', false, 1), 0);
  assert.equal(passRounds(1, 'flip', false, 2), 1);
  assert.equal(passRounds(1, 'flip', true, 2), 2);
  assert.equal(passRounds(3, 'flip', true, 2), 3);
  assert.equal(passRounds(0, 'review', true, 5), 1);
  assert.equal(passRounds(2, 'review', false, 1), 2);
  // 리콜 and the 스펠 modes go in 회차 too.
  for (const mode of ['multiple', 'write', 'spell', 'listen']) {
    assert.equal(passRounds(0, mode, true, 1), 1);
    assert.equal(passRounds(1, mode, false, 2), 1);
    assert.equal(passRounds(1, mode, true, 2), 2);
  }
  assert.equal(passRounds(0, 'match', true, 3), 1);
  assert.equal(passRounds(2, 'test', false, 1), 2);
});

const database = process.env.TEST_DATABASE_URL;

test('class materials enforce membership, progress, submissions, PDFs and MCP token revocation', { skip: !database }, async () => {
  const schema = `materials_test_${randomUUID().replaceAll('-', '')}`;
  const control = new pg.Pool({ connectionString: database });
  await control.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(database);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url.href;
  const { getPool, HttpError, query } = await import('../lib/db.js');
  const { routes: materialRoutes } = await import('../lib/materials.js');
  const { routes: mcpRoutes } = await import('../lib/mcp.js');

  async function actor(role) {
    const username = `${role}_${randomUUID().slice(0, 8)}`;
    const { rows: [user] } = await query(
      "INSERT INTO users (username, name, role, password_hash, status) VALUES ($1,$1,$2,'unused','active') RETURNING id",
      [username, role],
    );
    const token = randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(token).digest('hex');
    await query("INSERT INTO sessions VALUES ($1,$2,now()+interval '1 day')", [digest, user.id]);
    return { id: user.id, name: username, cookie: `qb_session=${token}` };
  }

  async function call(path, { method = 'GET', input, cookie, token, status = 200, binary = false } = {}) {
    const url = `https://qbank.test/api/${path}`;
    const headers = new Headers();
    if (cookie) headers.set('Cookie', cookie);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    let body = input;
    if (input !== undefined && !(input instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(input);
    }
    const request = new Request(url, { method, headers, body });
    const handler = path.startsWith('mcp') ? mcpRoutes : materialRoutes;
    const response = await handler({ request }, path.split('/'));
    assert.equal(response.status, status);
    return binary ? response : response.json();
  }

  function fails(work, status) {
    return assert.rejects(work, (error) => error instanceof HttpError && error.status === status);
  }

  try {
    for (const file of ['001-accounts.sql', '002-exams.sql', '003-materials.sql', '004-credential-epoch.sql', '006-card-study.sql', '009-card-modes.sql', '010-decimal-points.sql', '021-material-news.sql', '028-list-order.sql', '031-card-memorize-rounds.sql', '033-card-pass-rounds.sql', '036-publishers.sql']) {
      await query(await readFile(new URL(`../db/${file}`, import.meta.url), 'utf8'));
    }
    const teacher = await actor('teacher');
    const outsider = await actor('teacher');
    const student = await actor('student');
    const { rows: [{ id: classId }] } = await query("INSERT INTO classes (name) VALUES ('교실') RETURNING id");
    await query("INSERT INTO class_members (class_id,user_id,role) VALUES ($1,$2,'owner'),($1,$3,'student')",
      [classId, teacher.id, student.id]);
    const path = `classes/${classId}/materials`;
    const { material: deck } = await call(path, {
      method: 'POST', cookie: teacher.cookie,
      input: { type: 'cards', title: '단어장', studyGoal: { minMastered: 1, dueAt: '2027-01-15T00:00:00Z' } }, status: 201,
    });
    const deckPath = `${path}/${deck.id}`;
    assert.deepEqual((await call(path, { cookie: student.cookie })).materials, []);
    await fails(() => call(deckPath, { cookie: student.cookie }), 404);
    await fails(() => call(`${deckPath}/publish`, { method: 'POST', cookie: teacher.cookie, input: { published: true } }), 400);

    const imported = await call(`${deckPath}/cards/import`, {
      method: 'POST', cookie: teacher.cookie, input: { text: '앞면,예문,뒷면\nforest,We walked in the forest.,숲\nriver,,강' },
    });
    assert.equal(imported.imported, 2);
    assert.deepEqual(imported.material.cards.map(({ front, back, example }) => [front, back, example]),
      [['forest', '숲', 'We walked in the forest.'], ['river', '강', '']]);
    assert.equal(imported.material.authorName, teacher.name);
    assert.equal(imported.material.publishedBy, null);
    const deckShown = await call(`${deckPath}/publish`, { method: 'POST', cookie: teacher.cookie, input: { published: true } });
    assert.equal(deckShown.material.publishedBy, teacher.name);
    const summary = (await call(path, { cookie: student.cookie })).materials[0];
    // Learners see who published it, not who made it.
    assert.equal(summary.publishedBy, teacher.name);
    assert.equal(summary.authorName, undefined);
    assert.equal((await call(deckPath, { cookie: student.cookie })).material.publishedBy, teacher.name);
    assert.equal(summary.cardCount, 2);
    assert.equal(summary.cards.length, 0);
    assert.deepEqual(summary.studyGoal, { minMastered: 1, dueAt: '2027-01-15T00:00:00.000Z' });
    assert.equal((await call(deckPath, { cookie: student.cookie })).material.cards.length, 2);
    await fails(() => call(`${deckPath}/report`, { cookie: student.cookie }), 403);
    await fails(() => call(deckPath, { cookie: outsider.cookie }), 404);
    const { id: cardId } = imported.material.cards[0];
    for (let review = 0; review < 3; review += 1) {
      await call(`${deckPath}/progress`, {
        method: 'POST', cookie: student.cookie, input: { cardId, mode: 'write', result: 'easy' },
      });
    }
    const otherCardId = imported.material.cards[1].id;
    const recalled = await call(`${deckPath}/progress`, {
      method: 'POST', cookie: student.cookie, input: { cardId: otherCardId, mode: 'multiple', result: 'again' },
    });
    assert.deepEqual(recalled.mode, { cardId: otherCardId, mode: 'recall', passed: false, rounds: 0 });
    await call(`${deckPath}/progress`, {
      method: 'POST', cookie: student.cookie, input: { cardId: otherCardId, mode: 'flip', result: 'good' },
    });
    const own = await call(`${deckPath}/progress`, { cookie: student.cookie });
    assert.equal(own.progress.length, 2);
    const familyOf = (id) => Object.fromEntries(own.modes.filter((row) => row.cardId === id).map((row) => [row.mode, row.passed]));
    assert.deepEqual(familyOf(cardId), { spell: true });
    assert.deepEqual(familyOf(otherCardId), { memorize: true, recall: false });
    const report = (await call(`${deckPath}/report`, { cookie: teacher.cookie })).students;
    assert.equal(report[0].reviewed, 2);
    assert.equal(report[0].total, 2);
    assert.equal(report[0].goalMet, true);
    assert.deepEqual(report[0].modes, { memorize: 1, recall: 0, spell: 1 });
    const deckRow = (materials) => materials.find((item) => item.id === deck.id);
    assert.deepEqual(deckRow((await call(path, { cookie: student.cookie })).materials).progress, { reviewed: 2, mastered: 1 });
    assert.equal(deckRow((await call(path, { cookie: teacher.cookie })).materials).progress, null);

    // 암기 회차: 알아요 finishes the 회차 sent for that card; 모르겠어요 in a later 회차 and 복습 keep
    // a finished one, so a memorized card stays memorized. 초기화 starts 암기 over for the cards named.
    const flip = (id, result, round) => call(`${deckPath}/progress`, {
      method: 'POST', cookie: student.cookie, input: { cardId: id, mode: 'flip', result, ...(round === undefined ? {} : { round }) },
    });
    assert.deepEqual((await flip(cardId, 'again')).mode, { cardId, mode: 'memorize', passed: false, rounds: 0 });
    assert.deepEqual((await flip(cardId, 'good', 1)).mode, { cardId, mode: 'memorize', passed: true, rounds: 1 });
    assert.deepEqual((await flip(otherCardId, 'again', 2)).mode, { cardId: otherCardId, mode: 'memorize', passed: true, rounds: 1 });
    assert.deepEqual((await flip(otherCardId, 'good', 2)).mode, { cardId: otherCardId, mode: 'memorize', passed: true, rounds: 2 });
    const reviewed = await call(`${deckPath}/progress`, {
      method: 'POST', cookie: student.cookie, input: { cardId: otherCardId, mode: 'review', result: 'again' },
    });
    assert.deepEqual(reviewed.mode, { cardId: otherCardId, mode: 'memorize', passed: true, rounds: 2 });
    for (const round of [0, 1.5, '2', 1001]) await fails(() => flip(cardId, 'good', round), 400);
    const roundsOf = async () => Object.fromEntries((await call(`${deckPath}/progress`, { cookie: student.cookie })).modes
      .filter((row) => row.mode === 'memorize').map((row) => [row.cardId, row.rounds]));
    assert.deepEqual(await roundsOf(), { [cardId]: 1, [otherCardId]: 2 });
    const reset = (input, cookie = student.cookie) => call(`${deckPath}/progress/reset`, { method: 'POST', cookie, input });
    await fails(() => reset({ family: 'review', cardIds: [otherCardId] }), 400);
    await fails(() => reset({ family: 'memorize', cardIds: [] }), 400);
    await fails(() => reset({ family: 'memorize', cardIds: ['nope'] }), 400);
    await fails(() => reset({ family: 'memorize', cardIds: [otherCardId] }, outsider.cookie), 404);
    assert.deepEqual(await reset({ family: 'memorize', cardIds: [otherCardId, otherCardId.toUpperCase()] }),
      { family: 'memorize', cardIds: [otherCardId], reset: 1 });
    assert.deepEqual(await roundsOf(), { [cardId]: 1 });
    assert.deepEqual((await call(`${deckPath}/report`, { cookie: teacher.cookie })).students[0].modes, { memorize: 1, recall: 0, spell: 1 });

    // 리콜·스펠 회차: a right answer finishes the 회차 sent, so leaving and coming back picks up with
    // the cards still to answer; 처음부터 starts one family over and leaves the others.
    const answer = (id, mode, result, round) => call(`${deckPath}/progress`, {
      method: 'POST', cookie: student.cookie, input: { cardId: id, mode, result, round },
    });
    assert.deepEqual((await answer(otherCardId, 'multiple', 'good', 1)).mode, { cardId: otherCardId, mode: 'recall', passed: true, rounds: 1 });
    assert.deepEqual((await answer(otherCardId, 'multiple', 'again', 2)).mode, { cardId: otherCardId, mode: 'recall', passed: false, rounds: 1 });
    assert.deepEqual((await answer(otherCardId, 'multiple', 'good', 2)).mode, { cardId: otherCardId, mode: 'recall', passed: true, rounds: 2 });
    assert.deepEqual((await answer(cardId, 'listen', 'good', 2)).mode, { cardId, mode: 'spell', passed: true, rounds: 2 });
    const familyRounds = async (family) => Object.fromEntries((await call(`${deckPath}/progress`, { cookie: student.cookie })).modes
      .filter((row) => row.mode === family).map((row) => [row.cardId, row.rounds]));
    assert.deepEqual(await familyRounds('recall'), { [otherCardId]: 2 });
    assert.deepEqual(await reset({ family: 'recall', cardIds: [otherCardId, cardId] }), { family: 'recall', cardIds: [otherCardId, cardId], reset: 1 });
    assert.deepEqual(await familyRounds('recall'), {});
    assert.deepEqual(await familyRounds('spell'), { [cardId]: 2 }, '스펠 is kept');
    assert.deepEqual(await roundsOf(), { [cardId]: 1 }, '암기 is kept');
    await flip(otherCardId, 'good');
    const favorite = await call(`${deckPath}/favorites/${cardId}`, {
      method: 'PUT', cookie: student.cookie, input: { starred: true },
    });
    assert.deepEqual(favorite, { cardId, starred: true });
    assert.deepEqual((await call(`${deckPath}/favorites`, { cookie: student.cookie })).favorites, [cardId]);
    assert.deepEqual((await call(`${deckPath}/favorites`, { cookie: teacher.cookie })).favorites, []);
    const testSession = {
      id: randomUUID(), mode: 'timed-test', correct: 2, total: 2, durationSeconds: 18, limitSeconds: 30,
      answers: [{ cardId, answer: '숲' }, { cardId: imported.material.cards[1].id, answer: '틀린 답' }],
    };
    await call(`${deckPath}/sessions`, { method: 'POST', cookie: student.cookie, input: testSession, status: 201 });
    await call(`${deckPath}/sessions`, { method: 'POST', cookie: student.cookie, input: testSession });
    const { sessions } = await call(`${deckPath}/sessions`, { cookie: student.cookie });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].durationSeconds, 18);
    assert.equal(sessions[0].correct, 1);
    assert.equal((await call(`${deckPath}/sessions`, { cookie: teacher.cookie })).sessions.length, 0);
    const game = (durationMs) => ({ id: randomUUID(), mode: 'match', cardIds: [cardId, otherCardId], durationMs });
    await call(`${deckPath}/sessions`, { method: 'POST', cookie: student.cookie, input: game(15400), status: 201 });
    await call(`${deckPath}/sessions`, { method: 'POST', cookie: student.cookie, input: game(9800), status: 201 });
    await fails(() => call(`${deckPath}/sessions`, {
      method: 'POST', cookie: student.cookie, input: { ...game(5000), cardIds: [cardId, cardId] },
    }), 400);
    await fails(() => call(`${deckPath}/sessions`, {
      method: 'POST', cookie: student.cookie, input: { ...game(5000), cardIds: [cardId, randomUUID()] },
    }), 409);
    const reversed = await call(`${deckPath}/sessions`, {
      method: 'POST', cookie: student.cookie, status: 201,
      input: { ...testSession, id: randomUUID(), answerSide: 'front', answers: [{ cardId, answer: ' FOREST. ' }, { cardId: otherCardId, answer: '강' }] },
    });
    assert.equal(reversed.session.correct, 1);
    await fails(() => call(`${deckPath}/sessions`, {
      method: 'POST', cookie: student.cookie, input: { ...testSession, id: randomUUID(), answerSide: 'side' },
    }), 400);
    const history = await call(`${deckPath}/sessions`, { cookie: student.cookie });
    assert.equal(history.sessions.length, 2);
    assert.deepEqual(history.matches.recent.map((item) => item.durationMs), [9800, 15400]);
    assert.deepEqual(history.matches.best.map((item) => [item.total, item.durationMs, item.durationSeconds]), [[2, 9800, 10]]);
    const copy = await call(`${deckPath}/duplicate`, { method: 'POST', cookie: teacher.cookie, status: 201 });
    assert.equal(copy.material.published, false);
    assert.notEqual(copy.material.cards[0].id, cardId);
    assert.deepEqual(copy.material.studyGoal, { minMastered: 1, dueAt: null });
    const { rows: [{ id: destinationClassId }] } = await query("INSERT INTO classes (name) VALUES ('복사 대상') RETURNING id");
    const crossClassInput = { method: 'POST', cookie: teacher.cookie, input: { destinationClassId } };
    await fails(() => call(`${deckPath}/duplicate`, crossClassInput), 404);
    await query("INSERT INTO class_members (class_id,user_id,role) VALUES ($1,$2,'teacher')", [destinationClassId, teacher.id]);
    const { material: crossClassCopy } = await call(`${deckPath}/duplicate`, { ...crossClassInput, status: 201 });
    assert.equal(crossClassCopy.classId, destinationClassId);
    assert.equal(crossClassCopy.title, '단어장');
    assert.equal(crossClassCopy.published, false);
    assert.notEqual(crossClassCopy.cards[0].id, cardId);
    assert.equal((await query('SELECT COUNT(*)::int AS n FROM card_progress WHERE material_id=$1', [crossClassCopy.id])).rows[0].n, 0);

    const { material: pdf } = await call(path, {
      method: 'POST', cookie: teacher.cookie, input: { type: 'pdf', title: '자료' }, status: 201,
    });
    const form = new FormData();
    form.append('file', new Blob(['%PDF-1.7\n%%EOF'], { type: 'application/pdf' }), '교실 자료.pdf');
    const pdfPath = `${path}/${pdf.id}`;
    const uploaded = await call(`${pdfPath}/upload`, { method: 'POST', cookie: teacher.cookie, input: form });
    assert.equal(uploaded.material.fileName, '교실 자료.pdf');
    await fails(() => call(`${pdfPath}/file`, { cookie: student.cookie }), 404);
    await call(`${pdfPath}/publish`, { method: 'POST', cookie: teacher.cookie, input: { published: true } });
    const download = await call(`${pdfPath}/file`, { cookie: student.cookie, binary: true });
    assert.equal(download.headers.get('content-type'), 'application/pdf');
    assert.equal(await download.text(), '%PDF-1.7\n%%EOF');
    const duplicatedPdf = await call(`${pdfPath}/duplicate`, { method: 'POST', cookie: teacher.cookie, status: 201 });
    const duplicateDownload = await call(`${path}/${duplicatedPdf.material.id}/file`, { cookie: teacher.cookie, binary: true });
    assert.equal(await duplicateDownload.text(), '%PDF-1.7\n%%EOF');

    const { material: assignment } = await call(path, {
      method: 'POST', cookie: teacher.cookie, input: { type: 'assignment', title: '과제', points: 7.5, dueAt: '2099-12-10T09:00+09:00' }, status: 201,
    });
    assert.equal(assignment.points, 7.5);
    assert.equal(assignment.dueAt, '2099-12-10T00:00:00.000Z');
    await fails(() => call(path, {
      method: 'POST', cookie: teacher.cookie, input: { type: 'assignment', title: '시간대 누락', dueAt: '2099-12-10T09:00' },
    }), 400);
    await fails(() => call(path, {
      method: 'POST', cookie: teacher.cookie, input: { type: 'assignment', title: '세 자리 소수', points: 2.125 },
    }), 400);
    // A six-digit year typed into the deadline is refused, not saved as the year 202612.
    for (const dueAt of ['+202612-12-10T09:00:00+09:00', '202612-12-10T09:00+09:00', '1999-12-10T09:00+09:00', '2100-01-01T09:00+09:00']) {
      await fails(() => call(path, { method: 'POST', cookie: teacher.cookie, input: { type: 'assignment', title: '연도', dueAt } }), 400);
    }
    const assignmentPath = `${path}/${assignment.id}`;
    await call(`${assignmentPath}/publish`, { method: 'POST', cookie: teacher.cookie, input: { published: true } });
    const assignmentRow = async (cookie) => {
      const listing = await call(path, { cookie });
      return { ...listing, row: listing.materials.find((item) => item.id === assignment.id) };
    };
    assert.deepEqual((await assignmentRow(student.cookie)).row.progress, { submittedAt: null, score: null, graded: false });
    await call(`${assignmentPath}/submissions`, { method: 'POST', cookie: student.cookie, input: { content: '답변' } });
    // Teachers may hand in their own answer like a student; it stays out of the student counts.
    const teacherOwn = await call(`${assignmentPath}/submissions`, { method: 'POST', cookie: teacher.cookie, input: { content: '선생님 풀이' } });
    assert.equal(teacherOwn.submission.studentId, teacher.id);
    const teacherListing = await assignmentRow(teacher.cookie);
    assert.equal(teacherListing.studentCount, 1);
    assert.deepEqual(teacherListing.row.progress, { submitted: 1, toGrade: 1 });
    const pending = (await assignmentRow(student.cookie)).row.progress;
    assert.ok(Number.isFinite(Date.parse(pending.submittedAt)));
    assert.deepEqual({ ...pending, submittedAt: null }, { submittedAt: null, score: null, graded: false });
    await fails(() => call(`${assignmentPath}/submissions/${student.id}`, {
      method: 'PATCH', cookie: teacher.cookie, input: { score: 7.75, feedback: '' },
    }), 400);
    const result = await call(`${assignmentPath}/submissions/${student.id}`, {
      method: 'PATCH', cookie: teacher.cookie, input: { score: 4.25, feedback: '좋아요.' },
    });
    assert.equal(result.submission.score, 4.25);
    assert.deepEqual((await assignmentRow(teacher.cookie)).row.progress, { submitted: 1, toGrade: 0 });
    const graded = (await assignmentRow(student.cookie)).row.progress;
    assert.deepEqual({ score: graded.score, graded: graded.graded }, { score: 4.25, graded: true });
    const { submissions } = await call(`${assignmentPath}/submissions`, { cookie: student.cookie });
    assert.equal(submissions[0].feedback, '좋아요.');
    await fails(() => call(`${assignmentPath}/submissions`, {
      method: 'POST', cookie: student.cookie, input: { content: '재제출' },
    }), 409);

    // 새 자료: what someone else published since the student joined, until the student opens it.
    const news = async (cookie) => call(`${path}/news`, { cookie });
    const studentNews = await news(student.cookie);
    assert.equal(studentNews.count, 2);
    assert.deepEqual(studentNews.materials.map((item) => [item.id, item.type]), [[assignment.id, 'assignment'], [pdf.id, 'pdf']]);
    assert.equal((await news(teacher.cookie)).count, 0);
    const isNew = Object.fromEntries((await call(path, { cookie: student.cookie })).materials.map((item) => [item.id, item.isNew]));
    assert.deepEqual([isNew[deck.id], isNew[pdf.id], isNew[assignment.id]], [false, true, true]);
    await call(pdfPath, { cookie: student.cookie });
    assert.deepEqual((await news(student.cookie)).materials.map((item) => item.id), [assignment.id]);
    // Published again after it was taken down, it is news once more; 모두 읽음 clears the class.
    const hidden = await call(`${pdfPath}/publish`, { method: 'POST', cookie: teacher.cookie, input: { published: false } });
    assert.equal(hidden.material.publishedBy, null);
    await call(`${pdfPath}/publish`, { method: 'POST', cookie: teacher.cookie, input: { published: true } });
    assert.equal((await news(student.cookie)).count, 2);
    assert.deepEqual(await call(`${path}/news/read`, { method: 'POST', cookie: student.cookie }), { count: 0, materials: [] });
    assert.equal((await news(student.cookie)).count, 0);
    await fails(() => call(`${path}/news/read`, { cookie: student.cookie }), 405);
    await fails(() => news(outsider.cookie), 404);

    // Any account may hold a token, but it only reaches classes the account teaches.
    const { token: studentToken } = await call('mcp/tokens', {
      method: 'POST', cookie: student.cookie, input: { label: '학생' }, status: 201,
    });
    const { token } = await call('mcp/tokens', {
      method: 'POST', cookie: teacher.cookie, input: { label: '개발 테스트' }, status: 201,
    });

    const rpc = (method, params, options = {}) => call('mcp', {
      method: 'POST', token, input: { jsonrpc: '2.0', id: 1, method, params }, ...options,
    });
    const initialized = await rpc('initialize', { protocolVersion: '2025-11-25' });
    assert.equal(initialized.result.protocolVersion, '2025-11-25');
    const created = await rpc('tools/call', {
      name: 'materials_create',
      arguments: { classId, material: { type: 'notice', title: 'MCP 공지' } },
    });
    assert.equal(created.result.structuredContent.material.title, 'MCP 공지');
    // Each material says plainly whether students see it, and the list can be narrowed to either.
    const use = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result.structuredContent;
    const notice = created.result.structuredContent.material;
    assert.equal(notice.status, 'draft');
    const drafts = await use('materials_list', { classId, status: 'draft' });
    assert.ok(drafts.materials.some((item) => item.id === notice.id));
    assert.ok(drafts.materials.every((item) => item.status === 'draft' && item.published === false));
    assert.equal(drafts.counts.draft, drafts.materials.length);
    assert.equal((await use('materials_publish', { classId, id: notice.id, published: true })).material.status, 'published');
    const shown = await use('materials_list', { classId, status: 'published' });
    assert.ok(shown.materials.some((item) => item.id === notice.id));
    assert.ok(!(await use('materials_list', { classId, status: 'draft' })).materials.some((item) => item.id === notice.id));
    assert.equal((await rpc('tools/call', { name: 'materials_list', arguments: { classId, status: 'hidden' } })).result.isError, true);
    const exam = await rpc('tools/call', {
      name: 'exams_create',
      arguments: { classId, exam: { title: 'MCP 시험', subject: '국어', questions: [
        { type: 'short', prompt: '대표 답을 고르세요.', correct: ['답'], points: 3 },
      ] } },
    });
    assert.equal(exam.result.structuredContent.exam.title, 'MCP 시험');

    // 순서 바꾸기: the teacher's order is what students see too; a list that changed meanwhile is refused.
    {
      const listed = async (cookie) => (await call(path, { cookie })).materials.map((item) => item.id);
      const before = await listed(teacher.cookie);
      assert.ok(before.length > 2);
      const reversed = [...before].reverse();
      assert.deepEqual(await call(`${path}/order`, { method: 'PUT', cookie: teacher.cookie, input: { ids: reversed } }), { ids: reversed });
      assert.deepEqual(await listed(teacher.cookie), reversed);
      const visible = await listed(student.cookie);
      assert.ok(visible.length > 1 && visible.length < reversed.length);
      assert.deepEqual(visible, reversed.filter((id) => visible.includes(id)));
      const order = (input, cookie = teacher.cookie) => call(`${path}/order`, { method: 'PUT', cookie, input });
      await fails(() => order({ ids: reversed }, student.cookie), 403);
      await fails(() => order({ ids: reversed }, outsider.cookie), 404);
      await fails(() => order({ ids: reversed.slice(1) }), 409);
      await fails(() => order({ ids: [...reversed, reversed[0]] }), 400);
      await fails(() => order({ ids: 'all' }), 400);
      await fails(() => call(`${path}/order`, { cookie: teacher.cookie }), 405);
      // A material made after the order was set comes first; the rest keep their places.
      const { material: fresh } = await call(path, {
        method: 'POST', cookie: teacher.cookie, input: { type: 'notice', title: '새 공지' }, status: 201,
      });
      assert.deepEqual(await listed(teacher.cookie), [fresh.id, ...reversed]);
      const arranged = [...reversed.slice(1), fresh.id, reversed[0]];
      assert.deepEqual((await use('materials_reorder', { classId, ids: arranged })).ids, arranged);
      assert.deepEqual(await listed(teacher.cookie), arranged);
      assert.equal((await rpc('tools/call', { name: 'materials_reorder', arguments: { classId, ids: arranged.slice(1) } })).result.isError, true);
      const examId = exam.result.structuredContent.exam.id;
      assert.deepEqual((await use('exams_reorder', { classId, ids: [examId] })).ids, [examId]);
      assert.equal((await rpc('tools/call', { name: 'exams_reorder', arguments: { classId, ids: [] } })).result.isError, true);
    }

    const { token: outsiderToken } = await call('mcp/tokens', {
      method: 'POST', cookie: outsider.cookie, input: { label: '외부 교사' }, status: 201,
    });
    const denied = await rpc('tools/call', {
      name: 'materials_get',
      arguments: { classId, id: deck.id },
    }, { token: outsiderToken });
    assert.equal(denied.result.isError, true);
    assert.equal('structuredContent' in denied.result, false);
    const studentDenied = await rpc('tools/call', {
      name: 'materials_create',
      arguments: { classId, material: { type: 'notice', title: '학생 공지' } },
    }, { token: studentToken });
    assert.equal(studentDenied.result.isError, true);
    await query('UPDATE users SET credential_epoch=credential_epoch+1 WHERE id=$1', [teacher.id]);
    await rpc('tools/list', null, { status: 401, binary: true });
  } finally {
    await getPool().end();
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});
