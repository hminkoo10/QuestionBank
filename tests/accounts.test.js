import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;

test('account approval, session rotation, class ownership, requests, and invitations', { skip: !database }, async () => {
  const schema = `account_test_${randomUUID().replaceAll('-', '')}`;
  const control = new pg.Pool({ connectionString: database });
  await control.query(`CREATE SCHEMA ${schema}`);
  const scopedUrl = new URL(database);
  scopedUrl.searchParams.set('options', `-c search_path=${schema}`);
  const previousDatabase = process.env.DATABASE_URL;
  const previousOrigin = process.env.APP_ORIGIN;
  process.env.DATABASE_URL = scopedUrl.href;
  process.env.APP_ORIGIN = 'https://qbank.test';
  const { getPool, HttpError, query } = await import('../lib/db.js');
  const { bootstrapAdmin, requireClass, requireUser, routes } = await import('../lib/accounts.js');

  async function call(path, { method = 'GET', input, cookie, status = 200 } = {}) {
    const headers = new Headers();
    if (cookie) headers.set('cookie', cookie);
    const response = await routes({ request: new Request(`https://qbank.test/api/${path}`, {
      method, headers, body: input === undefined ? undefined : JSON.stringify(input),
    }) }, path.split('?')[0].split('/'));
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return { body, cookie: response.headers.get('set-cookie') };
  }

  function login(username, password) {
    return call('auth/login', { method: 'POST', input: { username, password } });
  }

  function mustFail(work, status) {
    return assert.rejects(work, error => error instanceof HttpError && error.status === status);
  }

  try {
    await query(await readFile(new URL('../db/001-accounts.sql', import.meta.url), 'utf8'));
    await query(await readFile(new URL('../db/004-credential-epoch.sql', import.meta.url), 'utf8'));
    const admin = { username: 'root-user', password: 'temporary-test-admin-pass', name: '관리자' };
    assert.equal(await bootstrapAdmin(admin), true);
    assert.equal(await bootstrapAdmin(admin), false);
    const { cookie: adminCookie } = await login(admin.username, admin.password);
    assert.match(adminCookie, /HttpOnly; SameSite=Lax/);
    assert.match(adminCookie, /; Secure$/);

    const student = { username: 'Pending.Student', password: 'test-student-password', name: '김학생', role: 'student' };
    const signup = await call('auth/signup', { method: 'POST', input: student, status: 201 });
    const studentId = signup.body.user.id;
    assert.equal(signup.body.user.status, 'pending');
    assert.equal(signup.body.user.username, 'pending.student');
    assert.equal('passwordHash' in signup.body.user, false);
    await mustFail(() => login(student.username, student.password), 403);
    await call(`admin/users/${studentId}`, { cookie: adminCookie, method: 'PATCH', input: { status: 'active' } });
    const { cookie: studentCookie } = await login(student.username, student.password);
    await mustFail(() => call('admin/users', { cookie: studentCookie }), 403);
    await mustFail(() => call('classes', { cookie: studentCookie, method: 'POST', input: { name: '학생의 클래스' } }), 403);

    const teacher = { username: 'good.teacher', password: 'test-teacher-temp-pass', name: '이선생', role: 'teacher' };
    const extraStudent = { username: 'other.student', password: 'test-another-temp-pass', name: '박학생', role: 'student' };
    await call('admin/users', { cookie: adminCookie, method: 'POST', input: { accounts: [teacher, extraStudent] }, status: 201 });
    await mustFail(() => call('admin/users', { cookie: adminCookie, method: 'POST', input: { accounts: [
      { ...extraStudent, username: 'do.not.insert' }, teacher,
    ] } }), 409);
    assert.equal((await query("SELECT count(*)::int AS n FROM users WHERE username = 'do.not.insert'")).rows[0].n, 0);
    const { cookie: temporaryTeacherCookie } = await login(teacher.username, teacher.password);
    await mustFail(() => call('classes', { cookie: temporaryTeacherCookie }), 403);
    const { cookie: teacherCookie } = await call('auth/password', { cookie: temporaryTeacherCookie, method: 'POST', input: {
      currentPassword: teacher.password,
      newPassword: 'test-permanent-teacher-pass',
    } });
    assert.equal((await call('auth/me', { cookie: temporaryTeacherCookie })).body.user, null);
    const teacherUser = await requireUser(new Request('https://qbank.test', { headers: { cookie: teacherCookie } }));
    assert.equal(teacherUser.credentialEpoch, 1);

    const { body: { class: classroom } } = await call('classes', { cookie: adminCookie, method: 'POST', input: {
      name: '수학 실전반', visibility: 'public',
    }, status: 201 });
    const { body: { class: privateClass } } = await call('classes', { cookie: teacherCookie, method: 'POST', input: {
      name: '국어 비공개반', visibility: 'private',
    }, status: 201 });
    assert.deepEqual((await call('classes?search=수학', { cookie: studentCookie })).body.classes.map(row => row.id), [classroom.id]);
    await mustFail(() => call(`classes/${privateClass.id}`, { cookie: studentCookie }), 404);
    await mustFail(() => call(`classes/${privateClass.id}/join`, { cookie: studentCookie, method: 'POST' }), 404);

    const join = await call(`classes/${classroom.id}/join`, { cookie: studentCookie, method: 'POST' });
    assert.equal(join.body.status, 'pending');
    const memberList = await call(`classes/${classroom.id}/members`, { cookie: adminCookie });
    assert.equal(memberList.body.requests[0].userId, studentId);
    await call(`classes/${classroom.id}/requests/${studentId}`, {
      cookie: adminCookie, method: 'PATCH', input: { status: 'approved' },
    });
    const user = await requireUser(new Request('https://qbank.test', { headers: { cookie: studentCookie } }));
    assert.equal((await requireClass(user, classroom.id)).role, 'student');
    await mustFail(() => requireClass(user, classroom.id, { teacher: true }), 403);

    const { body: { invite: targeted } } = await call(`classes/${privateClass.id}/invites`, { cookie: teacherCookie, method: 'POST',
      input: { username: student.username, role: 'student' }, status: 201,
    });
    assert.equal((await call('auth/invitations', { cookie: studentCookie })).body.invites[0].id, targeted.id);
    await call(`auth/invitations/${targeted.id}`, { cookie: studentCookie, method: 'POST' });
    assert.equal((await requireClass(user, privateClass.id)).role, 'student');

    const { body: { invite: shareable } } = await call(`classes/${classroom.id}/invites`, { cookie: adminCookie, method: 'POST',
      input: { role: 'teacher', expiresInHours: 24 }, status: 201,
    });
    await mustFail(() => call('classes/accept-invite', { cookie: studentCookie, method: 'POST', input: { token: shareable.token } }), 403);
    const accepted = await call('classes/accept-invite', { cookie: teacherCookie, method: 'POST', input: { token: shareable.token } });
    assert.equal(accepted.body.class.canManage, true);
    assert.equal(accepted.body.class.canAdminister, false);
    await mustFail(() => call(`classes/${classroom.id}/invites`, { cookie: teacherCookie, method: 'POST', input: { role: 'teacher' } }), 403);

    const { cookie: temporaryExtraCookie } = await login(extraStudent.username, extraStudent.password);
    const { cookie: extraCookie } = await call('auth/password', { cookie: temporaryExtraCookie, method: 'POST', input: {
      currentPassword: extraStudent.password, newPassword: 'test-another-student-pass',
    } });
    const { body: { class: limitedClass } } = await call('classes', { cookie: adminCookie, method: 'POST', input: {
      name: '한 자리 초대반',
    }, status: 201 });
    const { body: { invite: oneSeat } } = await call(`classes/${limitedClass.id}/invites`, { cookie: adminCookie,
      method: 'POST', input: { role: 'student', maxUses: 1 }, status: 201,
    });
    const contenders = await Promise.allSettled([studentCookie, extraCookie].map(cookie =>
      call('classes/accept-invite', { cookie, method: 'POST', input: { token: oneSeat.token } })));
    assert.equal(contenders.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(contenders.find(result => result.status === 'rejected').reason.status, 410);

    await call(`admin/users/${studentId}`, { cookie: adminCookie, method: 'PATCH', input: { status: 'disabled' } });
    assert.equal((await call('auth/me', { cookie: studentCookie })).body.user, null);
    await mustFail(() => login(student.username, student.password), 403);
  } finally {
    await getPool().end();
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
    if (previousDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabase;
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  }
});
