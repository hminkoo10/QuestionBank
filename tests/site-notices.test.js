import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
const origin = 'https://qbank.test';

test('관리자 공지: administrators write notices, everyone signed in reads the ones up now', { skip: !database }, async (t) => {
  const schema = 'site_notices_test_' + randomUUID().replaceAll('-', '');
  const control = new pg.Pool({ connectionString: database });
  await control.query('CREATE SCHEMA ' + schema);
  const scoped = new URL(database);
  scoped.searchParams.set('options', '-c search_path=' + schema);
  const previous = { database: process.env.DATABASE_URL, origin: process.env.APP_ORIGIN };
  process.env.DATABASE_URL = scoped.href;
  process.env.APP_ORIGIN = origin;
  const { getPool, query } = await import('../lib/db.js');
  const handlers = await import('../app/api/[...parts]/route.js');

  async function actor(name, role = 'user') {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    await query("INSERT INTO users (id, username, name, role, password_hash, status) VALUES ($1,$2,$3,$4,'unused','active')",
      [id, id, name, role]);
    await query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,now() + interval '1 hour')", [hash, id]);
    return { id, cookie: 'qb_session=' + token };
  }

  async function call(viewer, method, path, body, status = 200) {
    const parts = path.split('/');
    const headers = { origin };
    if (viewer) headers.cookie = viewer.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const request = new Request(`${origin}/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const response = await handlers[method](request, { params: Promise.resolve({ parts }) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return result;
  }

  try {
    const migrations = new URL('../db/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(name => /^\d+-.+\.sql$/.test(name)).sort()) {
      await query(await readFile(new URL(file, migrations), 'utf8'));
    }
    const administrator = await actor('운영자', 'admin');
    const member = await actor('학생');
    let first;
    let second;

    await t.test('only administrators manage notices; anyone signed in reads them', async () => {
      await call(null, 'GET', 'notices', undefined, 401);
      assert.deepEqual(await call(member, 'GET', 'notices'), { notices: [] });
      await call(null, 'GET', 'admin/notices', undefined, 401);
      await call(member, 'GET', 'admin/notices', undefined, 403);
      await call(member, 'POST', 'admin/notices', { title: '몰래 쓴 공지' }, 403);
      await call(member, 'POST', 'notices', { title: '몰래 쓴 공지' }, 405);
      assert.deepEqual(await call(administrator, 'GET', 'admin/notices'), { notices: [] });
    });

    await t.test('a notice is checked before it is saved', async () => {
      await call(administrator, 'POST', 'admin/notices', {}, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '   ' }, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '가'.repeat(121) }, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '공지', body: '나'.repeat(2001) }, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '공지\u0007' }, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '공지', important: 'yes' }, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '공지', endsAt: 'tomorrow' }, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '공지', endsAt: new Date(Date.now() - 60_000).toISOString() }, 400);
      await call(administrator, 'POST', 'admin/notices', { title: '공지', endsAt: '2150-01-01T00:00:00Z' }, 400);
      const { rows: [{ count }] } = await query('SELECT count(*)::int AS count FROM site_notices');
      assert.equal(count, 0);
    });

    await t.test('notices go up, important ones first, with what the board needs', async () => {
      ({ notice: first } = await call(administrator, 'POST', 'admin/notices', { title: '  12월 점검 안내 ', body: '점검 시간:\r\n토요일 2시\n자세히: https://qbank.test/help' }, 201));
      assert.equal(first.title, '12월 점검 안내');
      assert.equal(first.body, '점검 시간:\n토요일 2시\n자세히: https://qbank.test/help');
      assert.equal(first.important, false);
      assert.equal(first.visible, true);
      assert.equal(first.shown, true);
      assert.equal(first.endsAt, null);
      assert.equal(first.authorName, '운영자');
      const ends = new Date(Date.now() + 86_400_000).toISOString();
      ({ notice: second } = await call(administrator, 'POST', 'admin/notices', { title: '시험 일정 변경', important: true, endsAt: ends }, 201));
      assert.equal(second.body, '');
      assert.equal(second.endsAt, ends);

      const { notices } = await call(member, 'GET', 'notices');
      assert.deepEqual(notices.map(notice => notice.title), ['시험 일정 변경', '12월 점검 안내']);
      assert.deepEqual(Object.keys(notices[0]).sort(), ['authorName', 'body', 'createdAt', 'id', 'important', 'title', 'updatedAt']);
      assert.deepEqual(notices.map(notice => notice.authorName), ['운영자', '운영자']);
      assert.equal(notices[1].createdAt, first.createdAt);
      const listed = await call(administrator, 'GET', 'admin/notices');
      assert.deepEqual(listed.notices.map(notice => notice.id), [second.id, first.id]);
    });

    await t.test('hiding keeps a notice for later; editing what it says brings it back to people who closed it', async () => {
      const hidden = await call(administrator, 'PATCH', `admin/notices/${first.id}`, { visible: false });
      assert.equal(hidden.notice.visible, false);
      assert.equal(hidden.notice.shown, false);
      assert.equal(hidden.notice.updatedAt, first.updatedAt);
      assert.deepEqual((await call(member, 'GET', 'notices')).notices.map(notice => notice.id), [second.id]);

      const shown = await call(administrator, 'PATCH', `admin/notices/${first.id}`, { visible: true, title: '12월 점검 안내' });
      assert.equal(shown.notice.shown, true);
      assert.equal(shown.notice.updatedAt, first.updatedAt, 'the same words keep it closed for those who closed it');

      const edited = await call(administrator, 'PATCH', `admin/notices/${first.id}`, { body: '점검이 끝났어요.', important: true });
      assert.equal(edited.notice.body, '점검이 끝났어요.');
      assert.equal(edited.notice.important, true);
      assert.notEqual(edited.notice.updatedAt, first.updatedAt);
      assert.equal(edited.notice.createdAt, first.createdAt);

      await call(administrator, 'PATCH', `admin/notices/${first.id}`, {}, 400);
      await call(administrator, 'PATCH', `admin/notices/${first.id}`, { title: '' }, 400);
      await call(administrator, 'PATCH', `admin/notices/${randomUUID()}`, { visible: false }, 404);
      await call(administrator, 'PATCH', 'admin/notices/not-a-notice', { visible: false }, 404);
      await call(member, 'PATCH', `admin/notices/${first.id}`, { visible: false }, 403);
    });

    await t.test('a notice past its end time leaves the board, and the end time can be cleared', async () => {
      await query("UPDATE site_notices SET ends_at = now() - interval '1 minute' WHERE id = $1", [second.id]);
      assert.deepEqual((await call(member, 'GET', 'notices')).notices.map(notice => notice.id), [first.id]);
      const { notices } = await call(administrator, 'GET', 'admin/notices');
      assert.equal(notices.find(notice => notice.id === second.id).shown, false);
      const cleared = await call(administrator, 'PATCH', `admin/notices/${second.id}`, { endsAt: null });
      assert.equal(cleared.notice.endsAt, null);
      assert.equal(cleared.notice.shown, true);
    });

    await t.test('deleting removes a notice for good', async () => {
      await call(member, 'DELETE', `admin/notices/${second.id}`, undefined, 403);
      assert.deepEqual(await call(administrator, 'DELETE', `admin/notices/${second.id}`), { ok: true });
      await call(administrator, 'DELETE', `admin/notices/${second.id}`, undefined, 404);
      assert.deepEqual((await call(member, 'GET', 'notices')).notices.map(notice => notice.id), [first.id]);
    });

    await t.test('a notice outlives the administrator who wrote it', async () => {
      await query('DELETE FROM users WHERE id = $1', [administrator.id]);
      const { rows: [row] } = await query('SELECT created_by FROM site_notices WHERE id = $1', [first.id]);
      assert.equal(row.created_by, null);
      const { notices } = await call(member, 'GET', 'notices');
      assert.equal(notices.length, 1);
      assert.equal(notices[0].authorName, null);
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
