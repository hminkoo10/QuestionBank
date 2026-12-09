import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
const origin = 'https://qbank.test';

test('클래스 공지: a class\'s teachers write notices, its members read the ones up now', { skip: !database }, async (t) => {
  const schema = 'class_notices_test_' + randomUUID().replaceAll('-', '');
  const control = new pg.Pool({ connectionString: database });
  await control.query('CREATE SCHEMA ' + schema);
  const scoped = new URL(database);
  scoped.searchParams.set('options', '-c search_path=' + schema);
  const previous = { database: process.env.DATABASE_URL, origin: process.env.APP_ORIGIN };
  process.env.DATABASE_URL = scoped.href;
  process.env.APP_ORIGIN = origin;
  const { getPool, query } = await import('../lib/db.js');
  const handlers = await import('../app/api/[...parts]/route.js');

  async function actor(name) {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    await query("INSERT INTO users (id, username, name, role, password_hash, status) VALUES ($1,$2,$3,'user','unused','active')", [id, id, name]);
    await query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,now() + interval '1 hour')", [hash, id]);
    return { id, cookie: 'qb_session=' + token };
  }

  async function call(viewer, method, path, body, status = 200, token) {
    const parts = path.split('/');
    const headers = { origin };
    if (viewer) headers.cookie = viewer.cookie;
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const request = new Request(`${origin}/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const response = await handlers[method](request, { params: Promise.resolve({ parts }) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  }

  try {
    const migrations = new URL('../db/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(name => /^\d+-.+\.sql$/.test(name)).sort()) {
      await query(await readFile(new URL(file, migrations), 'utf8'));
    }
    const owner = await actor('김담임');
    const coTeacher = await actor('이선생');
    const student = await actor('학생');
    const outsider = await actor('다른 반 학생');
    const { rows: [{ id: classId }] } = await query("INSERT INTO classes (name) VALUES ('3학년 2반') RETURNING id");
    const { rows: [{ id: otherClassId }] } = await query("INSERT INTO classes (name) VALUES ('다른 반') RETURNING id");
    await query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'owner'),($1,$3,'teacher'),($1,$4,'student'),($5,$6,'student'),($5,$2,'owner')",
      [classId, owner.id, coTeacher.id, student.id, otherClassId, outsider.id]);
    const path = `classes/${classId}/notices`;
    let first;
    let second;

    await t.test('only the class\'s teachers write; its members read; others never see the class', async () => {
      await call(null, 'GET', path, undefined, 401);
      assert.deepEqual(await call(student, 'GET', path), { notices: [] });
      assert.deepEqual(await call(owner, 'GET', path), { notices: [] });
      await call(outsider, 'GET', path, undefined, 404);
      await call(student, 'POST', path, { title: '몰래 쓴 공지' }, 403);
      await call(outsider, 'POST', path, { title: '몰래 쓴 공지' }, 404);
      await call(owner, 'GET', 'classes/not-a-class/notices', undefined, 404);
      await call(owner, 'PUT', path, { title: '공지' }, 405);
    });

    await t.test('a notice is checked before it is saved', async () => {
      await call(owner, 'POST', path, {}, 400);
      await call(owner, 'POST', path, { title: '   ' }, 400);
      await call(owner, 'POST', path, { title: '가'.repeat(121) }, 400);
      await call(owner, 'POST', path, { title: '공지', body: '나'.repeat(2001) }, 400);
      await call(owner, 'POST', path, { title: '공지', endsAt: new Date(Date.now() - 60_000).toISOString() }, 400);
      const { rows: [{ count }] } = await query('SELECT count(*)::int AS count FROM class_notices');
      assert.equal(count, 0);
    });

    await t.test('any of the class\'s teachers posts; important ones come first for the students', async () => {
      ({ notice: first } = await call(owner, 'POST', path, { title: ' 수행평가 안내 ', body: '다음 주 화요일\n준비물: 계산기' }, 201));
      assert.equal(first.title, '수행평가 안내');
      assert.equal(first.authorName, '김담임');
      assert.equal(first.visible, true);
      assert.equal(first.shown, true);
      ({ notice: second } = await call(coTeacher, 'POST', path, { title: '교실 변경', important: true }, 201));
      assert.equal(second.authorName, '이선생');

      const { notices } = await call(student, 'GET', path);
      assert.deepEqual(notices.map(notice => notice.title), ['교실 변경', '수행평가 안내']);
      assert.deepEqual(Object.keys(notices[0]).sort(), ['authorName', 'body', 'createdAt', 'id', 'important', 'title', 'updatedAt']);
      const listed = await call(coTeacher, 'GET', path);
      assert.deepEqual(listed.notices.map(notice => notice.id), [second.id, first.id]);
      assert.ok(listed.notices.every(notice => notice.visible && notice.shown && notice.endsAt === null));
      assert.equal((await call(student, 'GET', `${path}/${first.id}`)).notice.title, '수행평가 안내');
    });

    await t.test('hiding keeps a notice for the teachers; an edit brings it back to those who closed it', async () => {
      const hidden = await call(coTeacher, 'PATCH', `${path}/${first.id}`, { visible: false });
      assert.equal(hidden.notice.shown, false);
      assert.equal(hidden.notice.updatedAt, first.updatedAt);
      assert.deepEqual((await call(student, 'GET', path)).notices.map(notice => notice.id), [second.id]);
      await call(student, 'GET', `${path}/${first.id}`, undefined, 404);
      assert.equal((await call(owner, 'GET', path)).notices.length, 2);

      const edited = await call(owner, 'PATCH', `${path}/${first.id}`, { visible: true, body: '수요일로 바뀌었어요.' });
      assert.equal(edited.notice.shown, true);
      assert.notEqual(edited.notice.updatedAt, first.updatedAt);
      await call(student, 'PATCH', `${path}/${first.id}`, { visible: false }, 403);
      await call(owner, 'PATCH', `${path}/${first.id}`, {}, 400);
      await call(owner, 'PATCH', `${path}/${randomUUID()}`, { visible: false }, 404);
    });

    await t.test('a notice belongs to its class, and comes down at its end time', async () => {
      const { notice: elsewhere } = await call(owner, 'POST', `classes/${otherClassId}/notices`, { title: '다른 반 공지' }, 201);
      await call(owner, 'PATCH', `${path}/${elsewhere.id}`, { title: '옮겨 쓰기' }, 404);
      await call(owner, 'DELETE', `${path}/${elsewhere.id}`, undefined, 404);
      await call(student, 'GET', `classes/${otherClassId}/notices`, undefined, 404);
      assert.deepEqual((await call(outsider, 'GET', `classes/${otherClassId}/notices`)).notices.map(notice => notice.title), ['다른 반 공지']);

      await query("UPDATE class_notices SET ends_at = now() - interval '1 minute' WHERE id = $1", [second.id]);
      assert.deepEqual((await call(student, 'GET', path)).notices.map(notice => notice.id), [first.id]);
      assert.equal((await call(owner, 'GET', path)).notices.find(notice => notice.id === second.id).shown, false);
      assert.equal((await call(owner, 'PATCH', `${path}/${second.id}`, { endsAt: null })).notice.shown, true);
    });

    await t.test('deleting removes a notice for good; a class holds at most 100', async () => {
      await call(student, 'DELETE', `${path}/${second.id}`, undefined, 403);
      assert.deepEqual(await call(coTeacher, 'DELETE', `${path}/${second.id}`), { ok: true });
      await call(coTeacher, 'DELETE', `${path}/${second.id}`, undefined, 404);
      await query("INSERT INTO class_notices (class_id, title) SELECT $1, '공지 ' || n FROM generate_series(1, 99) n", [classId]);
      await call(owner, 'POST', path, { title: '101번째 공지' }, 409);
      await query("DELETE FROM class_notices WHERE class_id = $1 AND title LIKE '공지 %'", [classId]);
    });

    await t.test('MCP tools manage the notices of a class the account teaches', async () => {
      const { token } = await call(coTeacher, 'POST', 'mcp/tokens', { label: '공지' }, 201);
      const { token: studentToken } = await call(student, 'POST', 'mcp/tokens', { label: '학생' }, 201);
      const use = (name, args, bearer = token) => call(null, 'POST', 'mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, 200, bearer);
      const created = (await use('notices_create', { classId, notice: { title: 'MCP 공지', important: true } })).result.structuredContent.notice;
      assert.equal(created.authorName, '이선생');
      assert.deepEqual((await call(student, 'GET', path)).notices.map(notice => notice.title), ['MCP 공지', '수행평가 안내']);
      const listed = (await use('notices_list', { classId })).result.structuredContent.notices;
      assert.ok(listed.some(notice => notice.id === created.id && notice.shown));
      assert.equal((await use('notices_update', { classId, id: created.id, notice: { visible: false } })).result.structuredContent.notice.shown, false);
      assert.deepEqual((await use('notices_delete', { classId, id: created.id })).result.structuredContent, { ok: true });
      assert.equal((await use('notices_list', { classId }, studentToken)).result.isError, true);
    });

    await t.test('notices outlive the teacher who wrote them, and go with their class', async () => {
      await query('DELETE FROM users WHERE id = $1', [owner.id]);
      const { notices } = await call(student, 'GET', path);
      assert.equal(notices.length, 1);
      assert.equal(notices[0].authorName, null);
      await query('DELETE FROM classes WHERE id = $1', [classId]);
      const { rows: [{ count }] } = await query('SELECT count(*)::int AS count FROM class_notices WHERE class_id = $1', [classId]);
      assert.equal(count, 0);
    });
  } finally {
    await getPool().end();
    await control.query('DROP SCHEMA ' + schema + ' CASCADE');
    await control.end();
    for (const [key, name] of [['database', 'DATABASE_URL'], ['origin', 'APP_ORIGIN']]) {
      if (previous[key] === undefined) delete process.env[name];
      else process.env[name] = previous[key];
    }
  }
});
