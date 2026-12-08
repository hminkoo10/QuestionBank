import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;

test('account lifecycle, class access, ownership, requests, and invitations', { skip: !database }, async () => {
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

  async function call(path, { method = 'GET', input, cookie, ip, status = 200 } = {}) {
    const headers = new Headers();
    if (cookie) headers.set('cookie', cookie);
    if (ip) headers.set('x-real-ip', ip);
    const response = await routes({ request: new Request(`https://qbank.test/api/${path}`, {
      method, headers, body: input === undefined ? undefined : JSON.stringify(input),
    }) }, path.split('?')[0].split('/'));
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return { body, cookie: response.headers.get('set-cookie') };
  }

  function login(username, password, ip) {
    return call('auth/login', { method: 'POST', input: { username, password }, ip });
  }

  function mustFail(work, status) {
    return assert.rejects(work, error => error instanceof HttpError && error.status === status);
  }

  try {
    const migrationDirectory = new URL('../db/', import.meta.url);
    const migrationFiles = (await readdir(migrationDirectory)).filter(name => /^\d+-.+\.sql$/.test(name)).sort();
    for (const file of migrationFiles) await query(await readFile(new URL(file, migrationDirectory), 'utf8'));
    const admin = { username: 'root-user', password: 'temporary-test-admin-pass', name: '관리자' };
    assert.equal(await bootstrapAdmin(admin), true);
    assert.equal(await bootstrapAdmin(admin), false);
    const { cookie: adminCookie } = await login(admin.username, admin.password);
    const adminUser = await requireUser(new Request('https://qbank.test', { headers: { cookie: adminCookie } }));
    assert.match(adminCookie, /HttpOnly; SameSite=Lax/);
    assert.match(adminCookie, /; Secure$/);

    const blockedIp = '192.0.2.10';
    const allowedIp = '198.51.100.20';
    const blockedPair = `login-account:${admin.username}:${blockedIp}`;
    const allowedPair = `login-account:${admin.username}:${allowedIp}`;
    const exhaustedIp = '203.0.113.30';
    await query(
      `INSERT INTO auth_rate_limits (scope, attempts, expires_at) VALUES
         ($1, 10, now() + interval '15 minutes'),
         ($2, 4, now() + interval '15 minutes'),
         ($3, 60, now() + interval '15 minutes')`,
      [blockedPair, allowedPair, `login:${exhaustedIp}`],
    );
    await mustFail(() => login(admin.username, admin.password, blockedIp), 429);
    assert.equal((await login(admin.username, admin.password, allowedIp)).body.user.id, adminUser.id);
    const remainingPairs = await query('SELECT scope, attempts FROM auth_rate_limits WHERE scope IN ($1, $2)', [blockedPair, allowedPair]);
    assert.deepEqual(remainingPairs.rows, [{ scope: blockedPair, attempts: 10 }]);
    await mustFail(() => login(admin.username, admin.password, exhaustedIp), 429);

    // Sign-up approval is off by default: a new account is active and signed in at once.
    assert.equal((await call('auth/me')).body.signupApproval, false);
    const quick = { username: 'Quick.User', password: 'test-quick-password', name: '최바로' };
    const quickSignup = await call('auth/signup', { method: 'POST', input: quick, status: 201 });
    assert.equal(quickSignup.body.user.status, 'active');
    assert.equal(quickSignup.body.user.role, 'user');
    assert.equal((await call('auth/me', { cookie: quickSignup.cookie })).body.user.username, 'quick.user');

    // With QB_SIGNUP_APPROVAL=on a sign-up waits for an administrator.
    const previousApproval = process.env.QB_SIGNUP_APPROVAL;
    const student = { username: 'Pending.Student', password: 'test-student-password', name: '김학생' };
    const waiting = { username: 'waiting.user', password: 'test-waiting-password', name: '정대기' };
    let signup;
    process.env.QB_SIGNUP_APPROVAL = 'on';
    try {
      assert.equal((await call('auth/me')).body.signupApproval, true);
      signup = await call('auth/signup', { method: 'POST', input: student, status: 201 });
      assert.equal(signup.body.user.status, 'pending');
      assert.equal(signup.body.user.role, 'user');
      assert.equal(signup.body.user.username, 'pending.student');
      assert.equal('passwordHash' in signup.body.user, false);
      assert.equal(signup.cookie, null);
      await mustFail(() => login(student.username, student.password), 403);
      assert.equal((await call('auth/signup', { method: 'POST', input: waiting, status: 201 })).body.user.status, 'pending');
      await mustFail(() => login(waiting.username, waiting.password), 403);
    } finally {
      if (previousApproval === undefined) delete process.env.QB_SIGNUP_APPROVAL;
      else process.env.QB_SIGNUP_APPROVAL = previousApproval;
    }
    const studentId = signup.body.user.id;
    await call(`admin/users/${studentId}`, { cookie: adminCookie, method: 'PATCH', input: { status: 'active' } });
    const { cookie: studentCookie } = await login(student.username, student.password);
    // An account still waiting when approval is turned off can sign in, and stays active.
    assert.equal((await login(waiting.username, waiting.password)).body.user.status, 'active');
    assert.equal((await query("SELECT status FROM users WHERE username = 'waiting.user'")).rows[0].status, 'active');
    // A rejected account stays locked out.
    const rejected = { username: 'rejected.user', password: 'test-rejected-password', name: '반려됨' };
    const { body: { user: rejectedUser } } = await call('auth/signup', { method: 'POST', input: rejected, status: 201 });
    await call(`admin/users/${rejectedUser.id}`, { cookie: adminCookie, method: 'PATCH', input: { status: 'rejected' } });
    await mustFail(() => login(rejected.username, rejected.password), 403);
    await mustFail(() => call('admin/users', { cookie: studentCookie }), 403);

    const teacher = { username: 'good.teacher', password: 'test-teacher-temp-pass', name: '이선생' };
    const extraStudent = { username: 'other.student', password: 'test-another-temp-pass', name: '박학생' };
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

    // 최근 접속: a signed-in request stamps the account, at most once a minute, and the
    // admin's account list puts sign-up requests first, then the most recently active accounts.
    const seenOf = async username => (await query('SELECT last_seen_at FROM users WHERE username = lower($1)', [username])).rows[0].last_seen_at;
    await query("UPDATE users SET last_seen_at = now() - interval '2 hours' WHERE username = lower($1)", [student.username]);
    await call('auth/me', { cookie: studentCookie });
    assert.ok(Date.now() - (await seenOf(student.username)).getTime() < 60_000, 'a request after a while stamps 최근 접속');
    await query("UPDATE users SET last_seen_at = now() - interval '30 seconds' WHERE username = lower($1)", [student.username]);
    const recentlySeen = await seenOf(student.username);
    await call('auth/me', { cookie: studentCookie });
    assert.deepEqual(await seenOf(student.username), recentlySeen, 'requests close together write once');
    await query("UPDATE users SET last_seen_at = now() - interval '1 day' WHERE username = $1", [teacher.username]);
    await query("UPDATE users SET status = 'pending' WHERE username = $1", [rejected.username]);
    const listed = (await call('admin/users', { cookie: adminCookie })).body.users;
    assert.equal(listed[0].username, rejected.username, 'a sign-up request waiting for approval stays first');
    const byRecency = listed.slice(1);
    const order = username => byRecency.findIndex(row => row.username === username.toLowerCase());
    assert.ok(order(admin.username) < order(teacher.username) && order(student.username) < order(teacher.username));
    assert.equal(byRecency.find(row => row.username === extraStudent.username).lastSeenAt, null);
    assert.ok(order(teacher.username) < order(extraStudent.username), 'accounts never used come last');
    const stamps = byRecency.map(row => row.lastSeenAt && new Date(row.lastSeenAt).getTime());
    assert.ok(stamps.every((value, place) => place === 0 || value === null || (stamps[place - 1] !== null && stamps[place - 1] >= value)),
      '최근 접속 순: ' + JSON.stringify(byRecency.map(row => [row.username, row.lastSeenAt])));
    await query("UPDATE users SET status = 'rejected' WHERE username = $1", [rejected.username]);
    // 접속 중: seen in the last three minutes by an account that still has a session.
    const onlineIn = (rows, username) => rows.find(row => row.username === username.toLowerCase()).online;
    assert.equal(onlineIn(listed, admin.username), true);
    assert.equal(onlineIn(listed, student.username), true, 'seen 30 seconds ago');
    assert.equal(onlineIn(listed, teacher.username), false, 'seen a day ago');
    assert.equal(onlineIn(listed, extraStudent.username), false, 'never signed in');
    assert.ok(listed.every(row => !Number.isNaN(new Date(row.createdAt).getTime())), '가입일 for every account');
    // An open app pings once a minute: a quiet account comes back to 접속 중, and signing out ends it.
    await query("DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = 'waiting.user')");
    const { cookie: waitingCookie, body: { user: { id: waitingId } } } = await login(waiting.username, waiting.password);
    await query("UPDATE users SET last_seen_at = now() - interval '10 minutes' WHERE id = $1", [waitingId]);
    const waitingDetail = async () => (await call(`admin/users/${waitingId}`, { cookie: adminCookie })).body.user;
    assert.equal((await waitingDetail()).online, false, 'quiet for ten minutes');
    assert.equal((await call('auth/ping', { method: 'POST', cookie: waitingCookie })).body.signedIn, true);
    const pinged = await waitingDetail();
    assert.equal(pinged.online, true, 'a ping brings back 접속 중');
    assert.ok(Date.now() - new Date(pinged.lastSeenAt).getTime() < 60_000, 'and stamps 최근 접속');
    assert.ok(pinged.createdAt, '가입일 in the account detail');
    await call('auth/logout', { method: 'POST', cookie: waitingCookie });
    assert.equal((await waitingDetail()).online, false, 'signing out ends 접속 중 at once');
    assert.equal((await call('auth/ping', { method: 'POST' })).body.signedIn, false);

    const { body: { class: classroom } } = await call('classes', { cookie: adminCookie, method: 'POST', input: {
      name: '수학 실전반', visibility: 'public',
    }, status: 201 });
    const { body: { class: privateClass } } = await call('classes', { cookie: teacherCookie, method: 'POST', input: {
      name: '국어 비공개반', visibility: 'private',
    }, status: 201 });
    assert.deepEqual((await call('classes?search=수학', { cookie: studentCookie })).body.classes.map(row => row.id), [classroom.id]);
    // A class's subject and color: chosen by its teacher, or (null) guessed from its name.
    assert.deepEqual([classroom.subject, classroom.color], [null, null]);
    const themed = await call(`classes/${privateClass.id}`, { cookie: teacherCookie, method: 'PATCH', input: { subject: 'korean', color: 'teal' } });
    assert.deepEqual([themed.body.class.subject, themed.body.class.color, themed.body.class.name], ['korean', 'teal', '국어 비공개반']);
    await mustFail(() => call(`classes/${privateClass.id}`, { cookie: teacherCookie, method: 'PATCH', input: { subject: 'alchemy' } }), 400);
    await mustFail(() => call(`classes/${privateClass.id}`, { cookie: teacherCookie, method: 'PATCH', input: { color: '#ff0000' } }), 400);
    const unthemed = await call(`classes/${privateClass.id}`, { cookie: teacherCookie, method: 'PATCH', input: { color: '' } });
    assert.deepEqual([unthemed.body.class.subject, unthemed.body.class.color], ['korean', null]);
    const { body: { class: englishClass } } = await call('classes', { cookie: teacherCookie, method: 'POST', input: {
      name: '영문법 기초', subject: 'english', color: 'violet',
    }, status: 201 });
    assert.deepEqual([englishClass.subject, englishClass.color], ['english', 'violet']);
    await mustFail(() => call('classes', { cookie: teacherCookie, method: 'POST', input: { name: '잘못된 색', color: 'gold' } }), 400);
    await query('DELETE FROM classes WHERE id = $1', [englishClass.id]);
    await mustFail(() => call(`classes/${privateClass.id}`, { cookie: studentCookie }), 404);
    await mustFail(() => call(`classes/${privateClass.id}/join`, { cookie: studentCookie, method: 'POST' }), 404);

    const join = await call(`classes/${classroom.id}/join`, { cookie: studentCookie, method: 'POST' });
    assert.equal(join.body.status, 'pending');
    const memberList = await call(`classes/${classroom.id}/members`, { cookie: adminCookie });
    assert.equal(memberList.body.requests[0].userId, studentId);
    const requestCount = async () => (await call('classes', { cookie: adminCookie })).body.classes
      .find(row => row.id === classroom.id).todo?.requests ?? 0;
    assert.equal(await requestCount(), 1);
    await call(`classes/${classroom.id}/requests/${studentId}`, {
      cookie: adminCookie, method: 'PATCH', input: { status: 'approved' },
    });
    // An approved request no longer counts on the class card.
    assert.equal(await requestCount(), 0);
    // Neither does a request the 구성원 page would not show: an account that was
    // disabled, or one that is a member already.
    await query("INSERT INTO class_join_requests (class_id, user_id, status) SELECT $1, id, 'pending' FROM users WHERE username = 'waiting.user'", [classroom.id]);
    assert.equal(await requestCount(), 1);
    await query("UPDATE users SET status = 'disabled' WHERE username = 'waiting.user'");
    assert.equal(await requestCount(), 0);
    assert.equal((await call(`classes/${classroom.id}/members`, { cookie: adminCookie })).body.requests.length, 0);
    await query("UPDATE users SET status = 'active' WHERE username = 'waiting.user'");
    await query("INSERT INTO class_members (class_id, user_id, role) SELECT $1, id, 'student' FROM users WHERE username = 'waiting.user'", [classroom.id]);
    assert.equal(await requestCount(), 0);
    await query("DELETE FROM class_members WHERE class_id = $1 AND user_id = (SELECT id FROM users WHERE username = 'waiting.user')", [classroom.id]);
    await query("DELETE FROM class_join_requests WHERE class_id = $1 AND user_id = (SELECT id FROM users WHERE username = 'waiting.user')", [classroom.id]);
    const user = await requireUser(new Request('https://qbank.test', { headers: { cookie: studentCookie } }));
    assert.equal((await requireClass(user, classroom.id)).role, 'student');
    await mustFail(() => requireClass(user, classroom.id, { teacher: true }), 403);

    const { body: { invite: targeted } } = await call(`classes/${privateClass.id}/invites`, { cookie: teacherCookie, method: 'POST',
      input: { username: student.username, role: 'student' }, status: 201,
    });
    assert.equal((await call('auth/invitations', { cookie: studentCookie })).body.invites[0].id, targeted.id);
    await call(`auth/invitations/${targeted.id}`, { cookie: studentCookie, method: 'POST' });
    assert.equal((await requireClass(user, privateClass.id)).role, 'student');

    const studentAdminPath = `admin/users/${studentId}`;
    await mustFail(() => call(studentAdminPath, { cookie: teacherCookie }), 403);
    await mustFail(() => call(studentAdminPath, { cookie: studentCookie, method: 'PATCH', input: { name: '변경 시도' } }), 403);
    await mustFail(() => call(`admin/users/${adminUser.id}`, { cookie: adminCookie, method: 'PATCH', input: { name: '변경 시도' } }), 404);
    await mustFail(() => call(studentAdminPath, { cookie: adminCookie, method: 'PATCH', input: { name: ' ' } }), 400);
    await mustFail(() => call(studentAdminPath, { cookie: adminCookie, method: 'PATCH', input: { username: '잘못된 아이디' } }), 400);
    await mustFail(() => call(studentAdminPath, { cookie: adminCookie, method: 'PATCH', input: { name: '새 이름', role: 'admin' } }), 400);
    await mustFail(() => call(studentAdminPath, { cookie: adminCookie, method: 'PATCH', input: { name: '새 이름', username: ' QUICK.USER ' } }), 409);
    const details = async () => (await call(studentAdminPath, { cookie: adminCookie })).body;
    const original = await details();
    assert.equal(original.user.name, student.name);
    assert.deepEqual(new Map(original.memberships.map(({ classId, className, role }) => [classId, { className, role }])), new Map([
      [classroom.id, { className: classroom.name, role: 'student' }],
      [privateClass.id, { className: privateClass.name, role: 'student' }],
    ]));

    const updatedName = '김수정';
    const updatedUsername = 'updated.student';
    const { body: { user: edited } } = await call(studentAdminPath, {
      cookie: adminCookie, method: 'PATCH', input: { name: ` ${updatedName} `, username: ' UPDATED.STUDENT ' },
    });
    // The detail adds 최근 접속 and 접속 중; a save answers with the profile alone.
    const { lastSeenAt: _lastSeenAt, online: _online, ...originalProfile } = original.user;
    assert.equal(typeof _online, 'boolean');
    assert.deepEqual(edited, { ...originalProfile, name: updatedName, username: updatedUsername });
    assert.deepEqual((await details()).memberships, original.memberships);
    assert.deepEqual((await call('auth/me', { cookie: studentCookie })).body.user, edited);
    await mustFail(() => login(student.username, student.password), 401);
    assert.equal((await login(updatedUsername, student.password)).body.user.id, studentId);

    await call(`classes/${privateClass.id}/members/${studentId}`, { cookie: adminCookie, method: 'PATCH', input: { role: 'teacher' } });
    const roles = new Map((await details()).memberships.map(({ classId, role }) => [classId, role]));
    assert.deepEqual(roles, new Map([[classroom.id, 'student'], [privateClass.id, 'teacher']]));
    await call(`classes/${privateClass.id}/members/${studentId}`, { cookie: adminCookie, method: 'PATCH', input: { role: 'student' } });

    // Class cards report what is waiting: an unsubmitted assignment for the student,
    // then the submission waiting to be graded for the class's teacher.
    const todoFor = async (cookie) => (await call('classes', { cookie })).body.classes.find(row => row.id === privateClass.id).todo;
    const todoAssignmentId = randomUUID();
    await query(
      "INSERT INTO class_materials (id, class_id, type, title, published) VALUES ($1, $2, 'assignment', '독후감', true)",
      [todoAssignmentId, privateClass.id],
    );
    assert.deepEqual(await todoFor(studentCookie), { assignments: 1 });
    assert.equal(await todoFor(teacherCookie), null);
    await query('INSERT INTO assignment_submissions (material_id, student_id, content) VALUES ($1, $2, $3)', [todoAssignmentId, studentId, '제출']);
    assert.equal(await todoFor(studentCookie), null);
    assert.deepEqual(await todoFor(teacherCookie), { toGrade: 1 });
    // A material the teacher has just published is news on the student's card, not the teacher's.
    const { rows: [{ id: teacherId }] } = await query("SELECT user_id AS id FROM class_members WHERE class_id = $1 AND role = 'owner'", [privateClass.id]);
    const newsId = randomUUID();
    await query(
      "INSERT INTO class_materials (id, class_id, type, title, published, published_at, created_by) VALUES ($1, $2, 'notice', '새 공지', true, now() + interval '1 second', $3)",
      [newsId, privateClass.id, teacherId],
    );
    assert.deepEqual(await todoFor(studentCookie), { news: 1 });
    assert.deepEqual(await todoFor(teacherCookie), { toGrade: 1 });
    await query('INSERT INTO material_reads (material_id, user_id, read_at) VALUES ($1, $2, now() + interval \'2 seconds\')', [newsId, studentId]);
    assert.equal(await todoFor(studentCookie), null);

    const { body: { invite: shareable } } = await call(`classes/${classroom.id}/invites`, { cookie: adminCookie, method: 'POST',
      input: { role: 'teacher', expiresInHours: 24 }, status: 201,
    });
    assert.equal(shareable.maxUses, null);
    // A student of the class who opens a teacher link becomes a teacher.
    const promoted = await call('classes/accept-invite', { cookie: studentCookie, method: 'POST', input: { token: shareable.token } });
    assert.equal(promoted.body.class.role, 'teacher');
    const accepted = await call('classes/accept-invite', { cookie: teacherCookie, method: 'POST', input: { token: shareable.token } });
    assert.equal(accepted.body.class.canManage, true);
    assert.equal(accepted.body.class.canAdminister, false);
    await mustFail(() => call(`classes/${classroom.id}/invites`, { cookie: teacherCookie, method: 'POST', input: { role: 'teacher' } }), 403);

    // An open link: anyone holding it can see the class name, sign up without waiting
    // for an administrator and land in the class as a student, signed in.
    const { body: { invite: openLink } } = await call(`classes/${privateClass.id}/invites`, { cookie: teacherCookie, method: 'POST',
      input: { role: 'student', expiresInHours: null, maxUses: null }, status: 201,
    });
    assert.equal(openLink.expiresAt, null);
    assert.equal(openLink.maxUses, null);
    assert.deepEqual((await call('auth/invite-preview', { method: 'POST', input: { token: openLink.token } })).body.invite,
      { className: '국어 비공개반', role: 'student', expiresAt: null });
    const linked = await call('auth/signup', { method: 'POST', status: 201,
      input: { username: 'link.student', password: 'test-link-student-pass', name: '최학생', invite: openLink.token } });
    assert.equal(linked.body.user.status, 'active');
    assert.equal(linked.body.class.role, 'student');
    assert.equal((await call('auth/me', { cookie: linked.cookie })).body.user.username, 'link.student');
    const linkedUser = await requireUser(new Request('https://qbank.test', { headers: { cookie: linked.cookie } }));
    assert.equal((await requireClass(linkedUser, privateClass.id)).role, 'student');

    // A used-up link turns sign-ups away without creating the account.
    const { body: { invite: single } } = await call(`classes/${privateClass.id}/invites`, { cookie: teacherCookie, method: 'POST',
      input: { role: 'student', maxUses: 1 }, status: 201,
    });
    await call('auth/signup', { method: 'POST', status: 201, input: { username: 'first.seat', password: 'test-first-seat-pass', name: '한자리', invite: single.token } });
    await mustFail(() => call('auth/signup', { method: 'POST', input: { username: 'second.seat', password: 'test-second-seat-pass', name: '두자리', invite: single.token } }), 410);
    await mustFail(() => call('auth/invite-preview', { method: 'POST', input: { token: single.token } }), 410);
    assert.equal((await query("SELECT count(*)::int AS n FROM users WHERE username = 'second.seat'")).rows[0].n, 0);

    // The owner decides who teaches; a teacher cannot change roles.
    await call(`classes/${privateClass.id}/members/${linkedUser.id}`, { cookie: teacherCookie, method: 'PATCH', input: { role: 'teacher' } });
    assert.equal((await requireClass(linkedUser, privateClass.id)).canManage, true);
    await mustFail(() => call(`classes/${privateClass.id}/members/${studentId}`, { cookie: linked.cookie, method: 'PATCH', input: { role: 'teacher' } }), 403);
    await call(`classes/${privateClass.id}/members/${linkedUser.id}`, { cookie: teacherCookie, method: 'PATCH', input: { role: 'student' } });
    assert.equal((await requireClass(linkedUser, privateClass.id)).canManage, false);

    const { cookie: temporaryExtraCookie } = await login(extraStudent.username, extraStudent.password);
    const { cookie: extraCookie } = await call('auth/password', { cookie: temporaryExtraCookie, method: 'POST', input: {
      currentPassword: extraStudent.password, newPassword: 'test-another-student-pass',
    } });
    // Any account can open a class and owns it.
    const { body: { class: ownClass } } = await call('classes', { cookie: extraCookie, method: 'POST', input: { name: '학생이 만든 스터디' }, status: 201 });
    assert.equal(ownClass.role, 'owner');
    assert.equal(ownClass.canAdminister, true);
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

    // Three levels of visibility: an open class is joined at once, a public one asks
    // its teachers, a private one stays out of the list.
    await mustFail(() => call('classes', { cookie: adminCookie, method: 'POST', input: { name: '잘못된 반', visibility: 'everyone' } }), 400);
    const { body: { class: openClass } } = await call('classes', { cookie: adminCookie, method: 'POST', input: {
      name: '누구나 영어반', visibility: 'open',
    }, status: 201 });
    const listedIds = (await call('classes', { cookie: extraCookie })).body.classes.map(row => row.id);
    assert.ok(listedIds.includes(openClass.id) && listedIds.includes(classroom.id));
    assert.equal(listedIds.includes(privateClass.id), false);
    const extraId = (await call('auth/me', { cookie: extraCookie })).body.user.id;
    const joinedOpen = await call(`classes/${openClass.id}/join`, { cookie: extraCookie, method: 'POST' });
    assert.equal(joinedOpen.body.status, 'approved');
    assert.equal(joinedOpen.body.class.role, 'student');
    // Members leave by removing themselves; an open class can be joined again.
    await call(`classes/${openClass.id}/members/${extraId}`, { cookie: extraCookie, method: 'DELETE' });
    assert.equal((await call(`classes/${openClass.id}`, { cookie: extraCookie })).body.class.role, null);
    assert.equal((await call(`classes/${openClass.id}/join`, { cookie: extraCookie, method: 'POST' })).body.class.role, 'student');
    await mustFail(() => call(`classes/${openClass.id}/members/${adminUser.id}`, { cookie: adminCookie, method: 'DELETE' }), 400);
    await mustFail(() => call(`classes/${openClass.id}/members/${adminUser.id}`, { cookie: extraCookie, method: 'DELETE' }), 400);

    // A public class that becomes open lets in the requests still waiting.
    const { body: { class: listedClass } } = await call('classes', { cookie: adminCookie, method: 'POST', input: {
      name: '승인제 국어반', visibility: 'public',
    }, status: 201 });
    assert.equal((await call(`classes/${listedClass.id}/join`, { cookie: studentCookie, method: 'POST' })).body.status, 'pending');
    await call(`classes/${listedClass.id}`, { cookie: adminCookie, method: 'PATCH', input: { visibility: 'open' } });
    assert.equal((await call(`classes/${listedClass.id}`, { cookie: studentCookie })).body.class.role, 'student');
    assert.equal((await call(`classes/${listedClass.id}/members`, { cookie: adminCookie })).body.requests.length, 0);
    // Leaving a public class clears the old approval, so joining asks again.
    await call(`classes/${listedClass.id}`, { cookie: adminCookie, method: 'PATCH', input: { visibility: 'public' } });
    await call(`classes/${listedClass.id}/members/${studentId}`, { cookie: studentCookie, method: 'DELETE' });
    const afterLeaving = (await call(`classes/${listedClass.id}`, { cookie: studentCookie })).body.class;
    assert.deepEqual([afterLeaving.role, afterLeaving.requestStatus], [null, null]);
    assert.equal((await call(`classes/${listedClass.id}/join`, { cookie: studentCookie, method: 'POST' })).body.status, 'pending');

    const resetPassword = 'reset-student-password';
    await call(studentAdminPath, { cookie: adminCookie, method: 'PATCH', input: { temporaryPassword: resetPassword } });
    assert.equal((await call('auth/me', { cookie: studentCookie })).body.user, null);
    await mustFail(() => login(updatedUsername, student.password), 401);
    const resetLogin = await login(updatedUsername, resetPassword);
    assert.equal(resetLogin.body.user.mustChangePassword, true);
    await mustFail(() => call('classes', { cookie: resetLogin.cookie }), 403);
    await call(studentAdminPath, { cookie: adminCookie, method: 'PATCH', input: { status: 'disabled' } });
    assert.equal((await call('auth/me', { cookie: resetLogin.cookie })).body.user, null);
    await mustFail(() => login(updatedUsername, resetPassword), 403);

    await mustFail(() => call(`admin/users/${studentId}`, { cookie: teacherCookie, method: 'DELETE' }), 403);
    await mustFail(() => call(`admin/users/${adminUser.id}`, { cookie: adminCookie, method: 'DELETE' }), 403);
    await mustFail(() => call(`admin/users/${teacherUser.id}`, { cookie: adminCookie, method: 'DELETE' }), 409);
    assert.equal((await call('auth/me', { cookie: teacherCookie })).body.user.id, teacherUser.id);

    const replacement = { username: 'new.owner', password: 'test-new-owner-password', name: '정선생' };
    const { body: { user: { id: replacementId } } } = await call('auth/signup', { method: 'POST', input: replacement, status: 201 });
    await call(`admin/users/${replacementId}`, { cookie: adminCookie, method: 'PATCH', input: { status: 'active' } });
    const { cookie: replacementCookie } = await login(replacement.username, replacement.password);
    const { body: { invite: replacementInvite } } = await call(`classes/${privateClass.id}/invites`, {
      method: 'POST', cookie: teacherCookie, input: { role: 'teacher', username: replacement.username }, status: 201,
    });
    await call(`auth/invitations/${replacementInvite.id}`, { cookie: replacementCookie, method: 'POST' });
    await call(`classes/${privateClass.id}/members/${replacementId}`, {
      method: 'PATCH', cookie: adminCookie, input: { role: 'owner' },
    });

    const examId = randomUUID();
    const assignmentId = randomUUID();
    const mcpTokenId = randomUUID();
    await query("INSERT INTO exams (id, class_id, author_id, draft) VALUES ($1, $2, $3, '{}')", [examId, privateClass.id, teacherUser.id]);
    await query("INSERT INTO exam_versions (exam_id, version, content) VALUES ($1, 1, '{}')", [examId]);
    await query(
      "INSERT INTO exam_attempts (id, exam_id, exam_version, user_id, started_at, status, layout) VALUES ($1, $2, 1, $3, now(), 'graded', '{}')",
      [randomUUID(), examId, studentId],
    );
    await query(
      "INSERT INTO class_materials (id, class_id, created_by, type, title) VALUES ($1, $2, $3, 'assignment', '공유 과제')",
      [assignmentId, privateClass.id, teacherUser.id],
    );
    await query(
      "INSERT INTO assignment_submissions (material_id, student_id, content, graded_by) VALUES ($1, $2, '과제 답안', $3)",
      [assignmentId, studentId, teacherUser.id],
    );
    await query(
      "INSERT INTO mcp_tokens (id, user_id, digest, label, credential_epoch) VALUES ($1, $2, $3, 'Test token', $4)",
      [mcpTokenId, teacherUser.id, Buffer.alloc(32), teacherUser.credentialEpoch],
    );

    await call(`admin/users/${teacherUser.id}`, { cookie: adminCookie, method: 'DELETE' });
    assert.equal((await call('auth/me', { cookie: teacherCookie })).body.user, null);
    assert.equal((await query('SELECT 1 FROM mcp_tokens WHERE id = $1', [mcpTokenId])).rowCount, 0);
    assert.equal((await call(`classes/${privateClass.id}`, { cookie: replacementCookie })).body.class.role, 'owner');
    assert.deepEqual((await query('SELECT author_id FROM exams WHERE id = $1', [examId])).rows, [{ author_id: null }]);
    assert.deepEqual((await query('SELECT created_by FROM class_materials WHERE id = $1', [assignmentId])).rows, [{ created_by: null }]);
    assert.deepEqual((await query('SELECT graded_by FROM assignment_submissions WHERE material_id = $1', [assignmentId])).rows, [{ graded_by: null }]);

    await call(`admin/users/${studentId}`, { cookie: adminCookie, method: 'DELETE' });
    const { body: { users } } = await call('admin/users', { cookie: adminCookie });
    assert.equal(users.some(account => [studentId, teacherUser.id].includes(account.id)), false);
    assert.equal((await query('SELECT 1 FROM exam_attempts WHERE user_id = $1', [studentId])).rowCount, 0);
    assert.equal((await query('SELECT 1 FROM assignment_submissions WHERE student_id = $1', [studentId])).rowCount, 0);

    // A class's owner deletes it after typing its name; another of its teachers cannot, and to
    // anyone outside it the class does not exist.
    await query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1, $2, 'teacher')", [ownClass.id, replacementId]);
    await mustFail(() => call(`classes/${ownClass.id}`, { cookie: replacementCookie, method: 'DELETE', input: { confirm: ownClass.name } }), 403);
    await mustFail(() => call(`classes/${ownClass.id}`, { cookie: quickSignup.cookie, method: 'DELETE', input: { confirm: ownClass.name } }), 404);
    await mustFail(() => call(`classes/${ownClass.id}`, { cookie: extraCookie, method: 'DELETE', input: { confirm: '다른 이름' } }), 400);
    assert.deepEqual((await call(`classes/${ownClass.id}`, { cookie: extraCookie, method: 'DELETE', input: { confirm: ownClass.name } })).body,
      { ok: true, name: ownClass.name });
    await mustFail(() => call(`classes/${ownClass.id}`, { cookie: extraCookie }), 404);

    // A site administrator deletes any class the same way; everything in it goes too.
    await mustFail(() => call(`admin/users/${replacementId}`, { cookie: adminCookie, method: 'DELETE' }), 409);
    await mustFail(() => call(`classes/${privateClass.id}`, { cookie: adminCookie, method: 'DELETE', input: { confirm: '다른 이름' } }), 400);
    await mustFail(() => call(`classes/${privateClass.id}`, { cookie: adminCookie, method: 'DELETE', input: {} }), 400);
    await mustFail(() => call(`classes/${randomUUID()}`, { cookie: adminCookie, method: 'DELETE', input: { confirm: privateClass.name } }), 404);
    const removed = await call(`classes/${privateClass.id}`, { cookie: adminCookie, method: 'DELETE', input: { confirm: ` ${privateClass.name} ` } });
    assert.deepEqual(removed.body, { ok: true, name: privateClass.name });
    await mustFail(() => call(`classes/${privateClass.id}`, { cookie: adminCookie }), 404);
    assert.equal((await call('classes', { cookie: replacementCookie })).body.classes.some(row => row.id === privateClass.id), false);
    for (const [table, column, value] of [['exams', 'id', examId], ['class_materials', 'id', assignmentId], ['class_members', 'class_id', privateClass.id], ['class_invites', 'class_id', privateClass.id]]) {
      assert.equal((await query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [value])).rowCount, 0, table);
    }
    // With the class gone its former owner no longer blocks deleting the account.
    await call(`admin/users/${replacementId}`, { cookie: adminCookie, method: 'DELETE' });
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
