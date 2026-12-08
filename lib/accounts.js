import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { adminLearning } from './admin-learning.js';
import { HttpError, json, query, readJson, transaction } from './db.js';
import { themeField } from './class-themes.js';
import { newsCounts } from './material-news.js';
import { rateLimit, spendRate } from './rate-limit.js';

const hashPasswordBytes = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const cookieName = 'qb_session';
const sessionSeconds = 14 * 24 * 60 * 60;
const classOwnershipLimit = 20;
const classCreationLimit = 5;
const usernamePattern = /^[a-z0-9_][a-z0-9_.-]{2,31}$/;
const uuidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
// Accounts are all alike (apart from administrators); roles belong to a class.
const classRoles = ['student', 'teacher'];
// open: anyone joins at once. public: listed, a teacher approves each request. private: invitations only.
const classVisibilities = ['open', 'public', 'private'];
// A join request waiting for a teacher: still pending, from a usable account that is not yet a member.
const reviewableRequest = (request, account) => `${request}.status = 'pending' AND ${account}.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM class_members cm WHERE cm.class_id = ${request}.class_id AND cm.user_id = ${request}.user_id)`;
// SQL for an invite that can still be used: not expired and not used up.
const openInvite = alias => `(${alias}.expires_at IS NULL OR ${alias}.expires_at > now()) AND (${alias}.max_uses IS NULL OR ${alias}.uses < ${alias}.max_uses)`;

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function assertUuid(id) {
  if (typeof id !== 'string' || !uuidPattern.test(id)) throw new HttpError(404, '요청한 항목을 찾을 수 없습니다.');
}

function textField(value, label, { min = 1, max = 120, fallback } = {}) {
  if (value === undefined && fallback !== undefined) return fallback;
  const text = typeof value === 'string' ? value.trim() : null;
  if (text === null || text.length < min || text.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) {
    throw new HttpError(400, `${label} 항목을 확인해 주세요.`);
  }
  return text;
}

function usernameValue(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!usernamePattern.test(name)) {
    throw new HttpError(400, '아이디는 영문 소문자, 숫자, 밑줄, 점 또는 하이픈으로 3~32자 입력해 주세요.');
  }
  return name;
}

function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128 || Buffer.byteLength(value) > 256) {
    throw new HttpError(400, '비밀번호는 8~128자로 입력해 주세요.');
  }
  return value;
}

function classRoleValue(value) {
  if (!classRoles.includes(value)) throw new HttpError(400, '선생님 또는 학생을 선택해 주세요.');
  return value;
}

async function passwordHash(value) {
  const salt = randomBytes(16);
  const hash = await hashPasswordBytes(passwordValue(value), salt, 64, scryptOptions);
  return `${salt.toString('hex')}$${hash.toString('hex')}`;
}

async function passwordMatches(value, stored) {
  if (typeof value !== 'string' || value.length > 128 || Buffer.byteLength(value) > 256) return false;
  const [salt = '', digestHex = ''] = stored?.split('$') ?? [];
  const expected = /^[a-f0-9]{128}$/.test(digestHex) ? Buffer.from(digestHex, 'hex') : null;
  const hash = await hashPasswordBytes(value, /^[a-f0-9]{32}$/.test(salt) ? Buffer.from(salt, 'hex') : Buffer.alloc(16), 64, scryptOptions);
  return expected !== null && timingSafeEqual(hash, expected);
}

function userView(row, includeCredentialEpoch = false) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    status: row.status,
    mustChangePassword: row.must_change_password,
    createdAt: row.created_at,
    ...(includeCredentialEpoch ? { credentialEpoch: row.credential_epoch } : {}),
  };
}

function classView(row, user) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    visibility: row.visibility,
    subject: row.subject ?? null,
    color: row.color ?? null,
    role: row.member_role ?? null,
    requestStatus: row.request_status ?? null,
    createdAt: row.created_at,
    canManage: user.role === 'admin' || ['owner', 'teacher'].includes(row.member_role),
    canAdminister: user.role === 'admin' || row.member_role === 'owner',
  };
}

function sessionToken(request) {
  const pair = (request.headers.get('cookie') ?? '').split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`));
  const token = pair?.slice(cookieName.length + 1) ?? '';
  return tokenPattern.test(token) ? token : null;
}

function sessionCookie(request, token, duration) {
  const origin = process.env.APP_ORIGIN ?? new URL(request.url).origin;
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${duration}${secure}`;
}

export async function currentUser(request, includeCredentialEpoch = false) {
  const token = sessionToken(request);
  if (!token) return null;
  const { rows } = await query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.status = 'active'`,
    [digest(token)],
  );
  if (rows[0]) await markSeen(rows[0]);
  return userView(rows[0], includeCredentialEpoch);
}

// 최근 접속: a signed-in request stamps its account, at most once a minute so browsing does
// not write on every call. An open app on screen pings once a minute (auth/ping), so the stamp
// stays fresh while someone is using it. A stamp that fails never fails the request.
const seenEveryMs = 60 * 1000;
async function markSeen(row) {
  if (row.last_seen_at && Date.now() - new Date(row.last_seen_at).getTime() < seenEveryMs) return;
  await query(
    "UPDATE users SET last_seen_at = now() WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '1 minute')",
    [row.id],
  ).catch(() => {});
}

// 접속 중: stamped within the last three minutes (pings come every minute, stamps at most once a
// minute) by an account that still has a session, so signing out ends it at once.
const onlineColumn = `COALESCE(u.last_seen_at > now() - interval '3 minutes'
  AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id AND s.expires_at > now()), false) AS online`;

// What an administrator sees of an account: its profile, 가입일 (createdAt), 최근 접속 and 접속 중.
function adminUserView(row) {
  return { ...userView(row), lastSeenAt: row.last_seen_at, online: Boolean(row.online) };
}

function checkUser(user, { allowTemporaryPassword = false } = {}) {
  if (!user) throw new HttpError(401, '로그인해 주세요.');
  if (user.mustChangePassword && !allowTemporaryPassword) {
    throw new HttpError(403, '임시 비밀번호를 변경해 주세요.');
  }
  return user;
}

export async function requireUser(request, options) {
  return checkUser(await currentUser(request, true), options);
}

export async function getActiveUser(id) {
  assertUuid(id);
  const { rows } = await query("SELECT * FROM users WHERE id = $1 AND status = 'active'", [id]);
  return checkUser(userView(rows[0], true));
}

async function requireAdmin(request) {
  const user = await requireUser(request);
  if (user.role !== 'admin') throw new HttpError(403, '관리자 권한이 필요합니다.');
  return user;
}

export async function listClasses(user, { search = '', manageable = false } = {}) {
  search = textField(search, '검색어', { min: 0, max: 120 });
  const { rows } = await query(
    `SELECT c.*, m.role AS member_role, r.status AS request_status
       FROM classes c LEFT JOIN class_members m ON m.class_id = c.id AND m.user_id = $1
       LEFT JOIN class_join_requests r ON r.class_id = c.id AND r.user_id = $1
      WHERE ($3 OR m.role IN ('owner', 'teacher') OR (NOT $4 AND (m.role IS NOT NULL OR c.visibility IN ('open', 'public'))))
        AND ($2 = '' OR position(lower($2) in lower(c.name || ' ' || c.description)) > 0)
      ORDER BY (m.role IS NOT NULL) DESC, c.created_at DESC, c.id LIMIT 250`,
    [user.id, search, user.role === 'admin', manageable],
  );
  return rows.map(row => classView(row, user));
}

// Whether a user runs a class: its owner, one of its teachers, or a site admin. Teachers can also
// take their class's exams and hand in its work like a student; queries use this to keep those
// records out of student counts, statistics and grading queues.
export const runsClass = (userColumn, classColumn) => `EXISTS (
  SELECT 1 FROM users ru LEFT JOIN class_members rm ON rm.user_id = ru.id AND rm.class_id = ${classColumn}
  WHERE ru.id = ${userColumn} AND (ru.role = 'admin' OR rm.role IN ('owner', 'teacher')))`;

// What waits for the viewer in each of their classes, shown on the class cards:
// open exams not yet taken and assignments not yet submitted for students;
// work to grade and pending join requests for the class's teachers.
async function classTodos(user, classes) {
  const teaching = classes.filter(item => ['owner', 'teacher'].includes(item.role)).map(item => item.id);
  const learning = classes.filter(item => item.role === 'student').map(item => item.id);
  const counts = new Map();
  const add = (rows, key) => {
    for (const row of rows) {
      const entry = counts.get(row.class_id) ?? {};
      entry[key] = (entry[key] ?? 0) + row.total;
      counts.set(row.class_id, entry);
    }
  };
  const work = [];
  if (teaching.length) {
    work.push(
      query(`SELECT e.class_id, COUNT(*)::int AS total FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
              WHERE e.class_id = ANY($1) AND a.status = 'submitted' AND NOT ${runsClass('a.user_id', 'e.class_id')}
              GROUP BY e.class_id`, [teaching]).then(({ rows }) => add(rows, 'toGrade')),
      query(`SELECT m.class_id, COUNT(*)::int AS total FROM assignment_submissions s JOIN class_materials m ON m.id = s.material_id
              WHERE m.class_id = ANY($1) AND s.graded_at IS NULL AND NOT ${runsClass('s.student_id', 'm.class_id')}
              GROUP BY m.class_id`, [teaching]).then(({ rows }) => add(rows, 'toGrade')),
      // The same requests the class's 구성원 page lists for review.
      query(`SELECT r.class_id, COUNT(*)::int AS total FROM class_join_requests r JOIN users u ON u.id = r.user_id
              WHERE r.class_id = ANY($1) AND ${reviewableRequest('r', 'u')} GROUP BY r.class_id`, [teaching]).then(({ rows }) => add(rows, 'requests')),
    );
  }
  if (learning.length) {
    work.push(
      query(`SELECT e.class_id, COUNT(*)::int AS total
               FROM exams e JOIN exam_versions v ON v.exam_id = e.id AND v.version = e.current_version
              WHERE e.class_id = ANY($1)
                AND (v.content->'settings'->>'opensAt' IS NULL OR (v.content->'settings'->>'opensAt')::timestamptz <= now())
                AND (v.content->'settings'->>'closesAt' IS NULL OR (v.content->'settings'->>'closesAt')::timestamptz > now())
                AND NOT EXISTS (SELECT 1 FROM exam_attempts a WHERE a.exam_id = e.id AND a.user_id = $2)
              GROUP BY e.class_id`, [learning, user.id]).then(({ rows }) => add(rows, 'exams')),
      query(`SELECT m.class_id, COUNT(*)::int AS total FROM class_materials m
              WHERE m.class_id = ANY($1) AND m.type = 'assignment' AND m.published
                AND (m.due_at IS NULL OR m.due_at > now() OR m.allow_late)
                AND NOT EXISTS (SELECT 1 FROM assignment_submissions s WHERE s.material_id = m.id AND s.student_id = $2)
              GROUP BY m.class_id`, [learning, user.id]).then(({ rows }) => add(rows, 'assignments')),
    );
  }
  // 새 자료 in every class the user belongs to.
  const member = classes.filter(item => item.role).map(item => item.id);
  if (member.length) work.push(newsCounts(member, user.id).then(rows => add(rows, 'news')));
  await Promise.all(work);
  return classes.map(item => ({ ...item, todo: counts.get(item.id) ?? null }));
}

async function classById(user, id, connection = { query }) {
  assertUuid(id);
  const { rows } = await connection.query(
    `SELECT c.*, m.role AS member_role, r.status AS request_status
       FROM classes c LEFT JOIN class_members m ON m.class_id = c.id AND m.user_id = $1
       LEFT JOIN class_join_requests r ON r.class_id = c.id AND r.user_id = $1
      WHERE c.id = $2`,
    [user.id, id],
  );
  if (!rows[0]) throw new HttpError(404, '클래스를 찾을 수 없습니다.');
  return classView(rows[0], user);
}

export async function requireClass(user, classId, { teacher = false, owner = false } = {}, connection) {
  const classroom = await classById(user, classId, connection);
  if (!classroom.role && user.role !== 'admin') throw new HttpError(404, '클래스를 찾을 수 없습니다.');
  if ((teacher && !classroom.canManage) || (owner && !classroom.canAdminister)) {
    throw new HttpError(403, '이 클래스에서 작업할 권한이 없습니다.');
  }
  return classroom;
}

async function lockClass(client, id) {
  assertUuid(id);
  const locked = await client.query('SELECT id FROM classes WHERE id = $1 FOR UPDATE', [id]);
  if (!locked.rowCount) throw new HttpError(404, '클래스를 찾을 수 없습니다.');
}

function requesterScope(request) {
  const forwarded = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',').at(-1) ?? '';
  return /^[\da-f.: ]{1,70}$/i.test(forwarded) ? forwarded.trim() : 'unknown';
}

function inviteToken(value) {
  if (typeof value !== 'string' || !tokenPattern.test(value)) throw new HttpError(400, '초대 링크를 확인해 주세요.');
  return value;
}

// New accounts wait for an administrator only when QB_SIGNUP_APPROVAL=on.
export function signupApproval() {
  return process.env.QB_SIGNUP_APPROVAL === 'on';
}

// A sign-up is active at once and signed in, unless sign-up approval is on: then
// it waits for an administrator. A sign-up through a class invite link is vouched
// for by that class's teacher, so it is always active and joins the class.
async function signup(request) {
  const input = await readRecord(request);
  const invited = input.invite === undefined || input.invite === '' ? null : digest(inviteToken(input.invite));
  if (invited) {
    const { rowCount } = await query(`SELECT 1 FROM class_invites i WHERE i.token_hash = $1 AND i.target_user_id IS NULL AND ${openInvite('i')}`, [invited]);
    if (!rowCount) throw new HttpError(410, '초대 링크가 만료되었거나 사용이 끝났습니다. 선생님께 새 링크를 받아 주세요.');
  }
  // A whole class may sign up from one school network through the same link.
  await rateLimit(invited ? `signup-invite:${requesterScope(request)}` : `signup:${requesterScope(request)}`, invited ? 120 : 10, 3600);
  const username = usernameValue(input.username);
  const name = textField(input.name, '실명', { max: 80 });
  const hash = await passwordHash(input.password);
  try {
    if (!invited && signupApproval()) {
      const { rows } = await query('INSERT INTO users (username, name, password_hash) VALUES ($1, $2, $3) RETURNING *', [username, name, hash]);
      return json({ user: userView(rows[0]) }, 201);
    }
    const token = randomBytes(32).toString('base64url');
    const { account, classroom } = await transaction(async client => {
      let invite = null;
      if (invited) {
        const { rows: [visible] } = await client.query('SELECT class_id FROM class_invites WHERE token_hash = $1', [invited]);
        if (!visible) throw new HttpError(410, '초대 링크가 만료되었거나 사용이 끝났습니다. 선생님께 새 링크를 받아 주세요.');
        await lockClass(client, visible.class_id);
        ({ rows: [invite] } = await client.query(
          `SELECT * FROM class_invites i WHERE i.token_hash = $1 AND i.target_user_id IS NULL AND ${openInvite('i')} FOR UPDATE`, [invited]));
        if (!invite) throw new HttpError(410, '초대 링크가 만료되었거나 사용이 끝났습니다. 선생님께 새 링크를 받아 주세요.');
      }
      const { rows: [created] } = await client.query(
        "INSERT INTO users (username, name, password_hash, status) VALUES ($1, $2, $3, 'active') RETURNING *", [username, name, hash]);
      if (invite) {
        await client.query('INSERT INTO class_members (class_id, user_id, role) VALUES ($1, $2, $3)', [invite.class_id, created.id, invite.role]);
        await client.query('UPDATE class_invites SET uses = uses + 1 WHERE id = $1', [invite.id]);
      }
      await client.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))',
        [digest(token), created.id, sessionSeconds]);
      const user = userView(created);
      return { account: user, classroom: invite ? await classById(user, invite.class_id, client) : null };
    });
    return json(classroom ? { user: account, class: classroom } : { user: account }, 201,
      { headers: { 'Set-Cookie': sessionCookie(request, token, sessionSeconds) } });
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, '이미 사용 중인 아이디입니다.');
    throw error;
  }
}

// What an invite link leads to, shown before signing in. Only someone holding the
// link's secret token learns the class name.
async function previewInvite(request) {
  await rateLimit(`invite-preview:${requesterScope(request)}`, 120, 900);
  const input = await readRecord(request);
  const { rows: [invite] } = await query(
    `SELECT i.*, c.name AS class_name FROM class_invites i JOIN classes c ON c.id = i.class_id
     WHERE i.token_hash = $1 AND i.target_user_id IS NULL AND ${openInvite('i')}`, [digest(inviteToken(input.token))]);
  if (!invite) throw new HttpError(410, '초대 링크가 만료되었거나 사용이 끝났습니다. 선생님께 새 링크를 받아 주세요.');
  return json({ invite: { className: invite.class_name, role: invite.role, expiresAt: invite.expires_at } });
}

async function login(request) {
  const ip = requesterScope(request);
  await rateLimit(`login:${ip}`, 60, 900);
  const input = await readRecord(request);
  const username = usernameValue(input.username);
  const accountScope = `login-account:${username}:${ip}`;
  await rateLimit(accountScope, 10, 900);
  const { rows } = await query('SELECT * FROM users WHERE username = $1', [username]);
  const account = rows[0];
  const valid = await passwordMatches(input.password, account?.password_hash);
  if (!valid) throw new HttpError(401, '아이디 또는 비밀번호를 확인해 주세요.');
  // Accounts left waiting from when approval was on can sign in once it is off.
  if (account.status === 'pending' && !signupApproval()) {
    const { rowCount } = await query("UPDATE users SET status = 'active' WHERE id = $1 AND status = 'pending'", [account.id]);
    if (rowCount) account.status = 'active';
  }
  if (account.status !== 'active') {
    const message = account.status === 'pending' ? '관리자가 가입 신청을 검토하고 있습니다.' : '이 계정은 사용할 수 없습니다.';
    throw new HttpError(403, message);
  }
  const token = randomBytes(32).toString('base64url');
  const session = await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
       SELECT $1, id, now() + make_interval(secs => $2) FROM users
       WHERE id = $3 AND status = 'active' AND password_hash = $4 AND username = $5 FOR SHARE`,
    [digest(token), sessionSeconds, account.id, account.password_hash, username],
  );
  if (session.rowCount !== 1) throw new HttpError(401, '다시 로그인해 주세요.');
  await query('DELETE FROM auth_rate_limits WHERE scope = $1', [accountScope]);
  await query('UPDATE users SET last_seen_at = now() WHERE id = $1', [account.id]);
  return json({ user: userView(account) }, 200, { headers: { 'Set-Cookie': sessionCookie(request, token, sessionSeconds) } });
}

async function logout(request) {
  const token = sessionToken(request);
  if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [digest(token)]);
  return json({ ok: true }, 200, { headers: { 'Set-Cookie': sessionCookie(request, '', 0) } });
}

async function changePassword(request) {
  const user = await requireUser(request, { allowTemporaryPassword: true });
  await rateLimit(`password:${user.id}`, 12, 900);
  const input = await readRecord(request);
  const { rows: [account] } = await query('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  if (!await passwordMatches(input.currentPassword, account?.password_hash)) {
    throw new HttpError(400, '현재 비밀번호를 확인해 주세요.');
  }
  if (input.currentPassword === input.newPassword) throw new HttpError(400, '새 비밀번호가 현재 비밀번호와 같을 수 없습니다.');
  const hash = await passwordHash(input.newPassword);
  const token = randomBytes(32).toString('base64url');
  const updated = await transaction(async client => {
    const { rows: [changed] } = await client.query(
      `UPDATE users SET password_hash = $1, must_change_password = false, credential_epoch = credential_epoch + 1
       WHERE id = $2 AND password_hash = $3 AND status = 'active' RETURNING *`,
      [hash, user.id, account.password_hash],
    );
    if (!changed) throw new HttpError(409, '계정 상태가 변경되었습니다. 다시 로그인해 주세요.');
    await client.query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
    await client.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))',
      [digest(token), user.id, sessionSeconds]);
    return changed;
  });
  return json({ user: userView(updated) }, 200, { headers: { 'Set-Cookie': sessionCookie(request, token, sessionSeconds) } });
}

async function readRecord(request, options) {
  const input = await readJson(request, options);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, '요청 형식을 확인해 주세요.');
  return input;
}

async function createUsers(request) {
  const input = await readJson(request);
  const supplied = Array.isArray(input) ? input : (input?.accounts ?? [input]);
  if (!Array.isArray(supplied) || !supplied.length || supplied.length > 100) {
    throw new HttpError(400, '한 번에 1~100개 계정을 입력해 주세요.');
  }
  const accounts = supplied.map(record => ({
    name: textField(record?.name, '실명', { max: 80 }),
    username: usernameValue(record?.username),
    password: passwordValue(record?.password ?? record?.temporaryPassword),
  }));
  if (new Set(accounts.map(account => account.username)).size !== accounts.length) {
    throw new HttpError(409, '중복된 아이디가 입력되었습니다.');
  }
  for (const account of accounts) {
    account.hash = await passwordHash(account.password);
  }
  try {
    const users = await transaction(async client => {
      const result = [];
      for (const { username, name, hash } of accounts) {
        const { rows: [user] } = await client.query(
          `INSERT INTO users (username, name, password_hash, status, must_change_password)
           VALUES ($1, $2, $3, 'active', true) RETURNING *`,
          [username, name, hash],
        );
        result.push(userView(user));
      }
      return result;
    });
    return json({ users }, 201);
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, '이미 사용 중인 아이디가 포함되어 있습니다.');
    throw error;
  }
}

async function adminUserDetail(id) {
  assertUuid(id);
  const { rows: [account] } = await query(
    `SELECT u.*, ${onlineColumn}, COALESCE((
        SELECT jsonb_agg(jsonb_build_object('classId', c.id, 'className', c.name, 'role', m.role) ORDER BY c.name, c.id)
        FROM class_members m JOIN classes c ON c.id = m.class_id WHERE m.user_id = u.id
      ), '[]'::jsonb) AS memberships
     FROM users u WHERE u.id = $1`,
    [id],
  );
  if (!account) throw new HttpError(404, '계정을 찾을 수 없습니다.');
  return json({ user: adminUserView(account), memberships: account.memberships });
}

async function editUserProfile(id, input) {
  if (Object.keys(input).some(field => field !== 'name' && field !== 'username')) {
    throw new HttpError(400, '실명과 아이디는 계정 상태나 비밀번호와 별도로 변경해 주세요.');
  }
  const name = input.name === undefined ? null : textField(input.name, '실명', { max: 80 });
  const username = input.username === undefined ? null : usernameValue(input.username);
  try {
    const { rows: [account] } = await query(
      `UPDATE users SET name = COALESCE($1, name), username = COALESCE($2, username)
       WHERE id = $3 AND role <> 'admin' RETURNING *`,
      [name, username, id],
    );
    if (!account) throw new HttpError(404, '수정할 계정을 찾을 수 없습니다.');
    return json({ user: userView(account) });
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, '이미 사용 중인 아이디입니다.');
    throw error;
  }
}

async function modifyUser(request, id) {
  assertUuid(id);
  const input = await readRecord(request);
  if (input.name !== undefined || input.username !== undefined) return editUserProfile(id, input);
  if (input.temporaryPassword === undefined && !['active', 'rejected', 'disabled'].includes(input.status)) {
    throw new HttpError(400, '계정 상태 또는 임시 비밀번호를 입력해 주세요.');
  }
  const hash = input.temporaryPassword === undefined ? null : await passwordHash(input.temporaryPassword);
  const user = await transaction(async client => {
    const { rows: [changed] } = await (hash
      ? client.query(`UPDATE users SET password_hash = $1, must_change_password = true, credential_epoch = credential_epoch + 1
                      WHERE id = $2 AND role <> 'admin' RETURNING *`, [hash, id])
      : client.query(`UPDATE users SET status = $1, credential_epoch = credential_epoch + CASE WHEN $1 <> 'active' THEN 1 ELSE 0 END
                      WHERE id = $2 AND role <> 'admin' RETURNING *`, [input.status, id]));
    if (!changed) throw new HttpError(404, '수정할 계정을 찾을 수 없습니다.');
    if (hash || input.status !== 'active') await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    return changed;
  });
  return json({ user: userView(user) });
}

async function deleteUser(id) {
  assertUuid(id);
  await transaction(async client => {
    const { rows: [account] } = await client.query('SELECT role FROM users WHERE id = $1 FOR UPDATE', [id]);
    if (!account) throw new HttpError(404, '삭제할 계정을 찾을 수 없습니다.');
    if (account.role === 'admin') throw new HttpError(403, '관리자 계정은 삭제할 수 없습니다.');

    const { rows: [ownedClass] } = await client.query(
      `SELECT c.name FROM class_members m JOIN classes c ON c.id = m.class_id
       WHERE m.user_id = $1 AND m.role = 'owner' ORDER BY c.name, c.id LIMIT 1`,
      [id],
    );
    if (ownedClass) {
      throw new HttpError(409, `‘${ownedClass.name}’ 등 소유 중인 클래스가 있습니다. 구성원 메뉴에서 활성 공동 교사에게 소유권을 넘기거나, 클래스 설정에서 클래스를 삭제한 후 다시 시도해 주세요.`);
    }

    // Foreign keys revoke account credentials and remove personal activity while retaining authored class content.
    await client.query('DELETE FROM users WHERE id = $1', [id]);
  });
  return json({ ok: true });
}

// A class's owner or a site administrator removes a class with everything in it: its exams and
// attempts, materials and submissions, card study records, live rooms, members, invites and join
// requests all go with it through the foreign keys. Its other teachers cannot, and anyone outside
// the class is told it does not exist. The class's name, typed again, guards against a slip.
async function deleteClass(request, user, id) {
  const input = await readRecord(request);
  const name = await transaction(async client => {
    await lockClass(client, id);
    const classroom = await requireClass(user, id, {}, client);
    if (!classroom.canAdminister) throw new HttpError(403, '클래스는 소유자나 관리자만 삭제할 수 있습니다.');
    if (typeof input.confirm !== 'string' || input.confirm.trim() !== classroom.name.trim()) {
      throw new HttpError(400, '확인을 위해 클래스 이름을 정확히 입력해 주세요.');
    }
    await client.query('DELETE FROM classes WHERE id = $1', [id]);
    return classroom.name;
  });
  return json({ ok: true, name });
}

function classroomFields(input, current) {
  const name = textField(input.name, '클래스 이름', { max: 100, fallback: current?.name });
  const description = textField(input.description, '클래스 설명', { min: 0, max: 1000, fallback: current?.description ?? '' });
  const visibility = input.visibility ?? current?.visibility ?? 'private';
  if (!classVisibilities.includes(visibility)) throw new HttpError(400, '클래스의 공개 범위를 확인해 주세요.');
  const subject = themeField(input.subject, 'subject');
  if (subject === false) throw new HttpError(400, '클래스 과목을 확인해 주세요.');
  const color = themeField(input.color, 'color');
  if (color === false) throw new HttpError(400, '클래스 색을 확인해 주세요.');
  return [name, description, visibility, subject === undefined ? current?.subject ?? null : subject, color === undefined ? current?.color ?? null : color];
}

async function checkOwnershipCapacity(client, ownerId) {
  // Serialize both creation and transfer for the receiving account.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('class-owner:' || $1::uuid::text, 0))", [ownerId]);
  const { rows: [usage] } = await client.query(
    `SELECT COUNT(*) >= $2 AS full FROM class_members WHERE user_id = $1 AND role = 'owner'`,
    [ownerId, classOwnershipLimit],
  );
  if (usage.full) throw new HttpError(409, `한 계정은 클래스를 최대 ${classOwnershipLimit}개 소유할 수 있습니다.`);
}

// Anyone may open a class and becomes its owner (its first teacher).
async function createClass(request, user) {
  const fields = classroomFields(await readRecord(request));
  const classroom = await transaction(async client => {
    const account = await client.query("SELECT id FROM users WHERE id = $1 AND status = 'active' FOR SHARE", [user.id]);
    if (!account.rowCount) throw new HttpError(401, '로그인해 주세요.');
    await checkOwnershipCapacity(client, user.id);
    if (!await spendRate(client, `class-create:${user.id}`, classCreationLimit, 3600)) {
      throw new HttpError(429, `한 시간 동안 클래스는 최대 ${classCreationLimit}개 만들 수 있습니다.`);
    }
    const { rows: [created] } = await client.query('INSERT INTO classes (name, description, visibility, subject, color) VALUES ($1, $2, $3, $4, $5) RETURNING *', fields);
    await client.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1, $2, 'owner')", [created.id, user.id]);
    return classView({ ...created, member_role: 'owner' }, user);
  });
  return json({ class: classroom }, 201);
}

// Joining an open class makes the user a student at once; joining a public class
// asks its teachers for approval.
async function joinClass(user, id) {
  const result = await transaction(async client => {
    await lockClass(client, id);
    const classroom = await classById(user, id, client);
    if (classroom.role) return { status: 'approved', class: classroom };
    if (classroom.visibility === 'open') {
      await admitStudents(client, id, [user.id]);
      return { status: 'approved', class: await classById(user, id, client) };
    }
    if (classroom.visibility !== 'public') throw new HttpError(404, '클래스를 찾을 수 없습니다.');
    await client.query(
      `INSERT INTO class_join_requests (class_id, user_id, status) VALUES ($1, $2, 'pending')
       ON CONFLICT (class_id, user_id) DO UPDATE SET status = 'pending', created_at = now()
       WHERE class_join_requests.status <> 'pending'`,
      [id, user.id],
    );
    return { status: 'pending' };
  });
  return json(result);
}

async function admitStudents(client, classId, userIds) {
  await client.query(
    `INSERT INTO class_members (class_id, user_id, role) SELECT $1, u.id, 'student' FROM users u
     WHERE u.id = ANY($2) AND u.status = 'active' ON CONFLICT (class_id, user_id) DO NOTHING`, [classId, userIds]);
  await client.query(
    "UPDATE class_join_requests SET status = 'approved' WHERE class_id = $1 AND user_id = ANY($2) AND status = 'pending'", [classId, userIds]);
}

async function membersOverview(user, id) {
  await requireClass(user, id, { teacher: true });
  const [members, requests] = await Promise.all([
    query(`SELECT u.*, m.role AS class_role, m.joined_at FROM class_members m JOIN users u ON u.id = m.user_id
           WHERE m.class_id = $1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'teacher' THEN 1 ELSE 2 END, u.name, u.username`, [id]),
    query(`SELECT u.*, r.status AS request_status, r.created_at AS requested_at FROM class_join_requests r
           JOIN users u ON u.id = r.user_id WHERE r.class_id = $1 AND ${reviewableRequest('r', 'u')} ORDER BY r.created_at`, [id]),
  ]);
  return json({
    members: members.rows.map(row => ({ ...userView(row), classRole: row.class_role, joinedAt: row.joined_at })),
    requests: requests.rows.map(row => ({ ...userView(row), userId: row.id, accountStatus: row.status, status: row.request_status, requestedAt: row.requested_at })),
  });
}

async function decideRequest(request, user, id, applicantId) {
  assertUuid(applicantId);
  const input = await readRecord(request);
  if (!['approved', 'rejected'].includes(input.status)) throw new HttpError(400, '승인 여부를 선택해 주세요.');
  await transaction(async client => {
    await lockClass(client, id);
    const classroom = await classById(user, id, client);
    if (!classroom.canManage) throw new HttpError(403, '가입 신청을 검토할 권한이 없습니다.');
    const { rows: [applicant] } = await client.query(
      `SELECT u.id FROM users u WHERE u.id = $2 AND u.status = 'active' AND EXISTS (
        SELECT 1 FROM class_join_requests WHERE class_id = $1 AND user_id = u.id AND status = 'pending'
      ) FOR SHARE OF u`,
      [id, applicantId],
    );
    if (!applicant) throw new HttpError(404, '검토할 가입 신청을 찾을 수 없습니다.');
    // Everyone joins as a student; the owner can make them a teacher afterwards.
    if (input.status === 'approved') {
      await client.query(
        "INSERT INTO class_members (class_id, user_id, role) VALUES ($1, $2, 'student') ON CONFLICT DO NOTHING",
        [id, applicantId],
      );
    }
    await client.query('UPDATE class_join_requests SET status = $1 WHERE class_id = $2 AND user_id = $3', [input.status, id, applicantId]);
  });
  return json({ status: input.status });
}

// null means no limit (an open link that never expires or admits anyone with it).
function positiveInteger(value, fallback, max) {
  if (value === undefined) return fallback;
  if (value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > max) throw new HttpError(400, '초대 설정을 확인해 주세요.');
  return value;
}

function inviteView(row) {
  return {
    id: row.id,
    classId: row.class_id,
    className: row.class_name,
    role: row.role,
    targetUsername: row.target_username ?? null,
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    uses: row.uses,
  };
}

async function createInvite(request, user, id) {
  const input = await readRecord(request);
  const role = classRoleValue(input.role ?? 'student');
  const username = input.username === undefined || input.username === '' ? null : usernameValue(input.username);
  // A link for a named account is single-use and expires; an open link may have no limits.
  const expiresInHours = username ? positiveInteger(input.expiresInHours, 72, 720) ?? 72 : positiveInteger(input.expiresInHours, 168, 720);
  const maxUses = positiveInteger(input.maxUses, null, 1000);
  const token = randomBytes(32).toString('base64url');
  const invite = await transaction(async client => {
    await lockClass(client, id);
    await requireClass(user, id, { teacher: true, owner: role === 'teacher' }, client);
    let target = null;
    if (username) {
      const { rows: [account] } = await client.query("SELECT id FROM users WHERE username = $1 AND status = 'active'", [username]);
      if (!account) throw new HttpError(404, '승인된 계정을 찾을 수 없습니다. 아이디를 모르면 초대 링크를 보내 주세요.');
      target = account.id;
    }
    const { rows: [created] } = await client.query(
      `INSERT INTO class_invites (class_id, token_hash, role, target_user_id, expires_at, max_uses)
       VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5), $6) RETURNING *`,
      [id, digest(token), role, target, expiresInHours, target ? 1 : maxUses],
    );
    return created;
  });
  return json({ invite: { ...inviteView({ ...invite, target_username: username }), token } }, 201);
}

async function acceptInvite(user, condition, value) {
  const classroom = await transaction(async client => {
    const account = await client.query("SELECT id FROM users WHERE id = $1 AND status = 'active' FOR SHARE", [user.id]);
    if (!account.rowCount) throw new HttpError(401, '로그인해 주세요.');
    const identityField = condition === 'id' ? 'id' : 'token_hash';
    const { rows: [visible] } = await client.query(
      `SELECT class_id FROM class_invites WHERE ${identityField} = $1 AND (expires_at IS NULL OR expires_at > now())`, [value]);
    if (!visible) throw new HttpError(404, '유효한 초대를 찾을 수 없습니다.');
    await lockClass(client, visible.class_id);
    const { rows: [invite] } = await client.query(
      `SELECT * FROM class_invites WHERE ${identityField} = $1 AND (expires_at IS NULL OR expires_at > clock_timestamp()) FOR UPDATE`, [value]);
    if (!invite || (invite.target_user_id && invite.target_user_id !== user.id) ||
        (condition === 'id' && invite.target_user_id !== user.id)) {
      throw new HttpError(404, '유효한 초대를 찾을 수 없습니다.');
    }
    const existing = await classById(user, invite.class_id, client);
    // A member already in the class keeps their place; a teacher invite promotes a student.
    const promote = existing.role === 'student' && invite.role === 'teacher';
    if (existing.role && !promote) return existing;
    if (invite.max_uses !== null && invite.uses >= invite.max_uses) throw new HttpError(410, '이 초대 링크는 사용이 완료되었습니다.');
    const membership = await client.query(
      `INSERT INTO class_members (class_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (class_id, user_id) DO UPDATE SET role = EXCLUDED.role WHERE class_members.role = 'student'`,
      [invite.class_id, user.id, invite.role],
    );
    if (membership.rowCount) await client.query('UPDATE class_invites SET uses = uses + 1 WHERE id = $1', [invite.id]);
    await client.query(
      "UPDATE class_join_requests SET status = 'approved' WHERE class_id = $1 AND user_id = $2",
      [invite.class_id, user.id],
    );
    return classById(user, invite.class_id, client);
  });
  return json({ class: classroom });
}

async function editMember(request, user, classId, memberId) {
  assertUuid(memberId);
  const input = request.method === 'PATCH' ? await readRecord(request) : null;
  if (input && !['owner', ...classRoles].includes(input.role)) throw new HttpError(400, '변경할 클래스 역할을 확인해 주세요.');
  await transaction(async client => {
    await lockClass(client, classId);
    const classroom = await classById(user, classId, client);
    const { rows: [member] } = await client.query(
      `SELECT m.role, u.status FROM class_members m JOIN users u ON u.id = m.user_id
       WHERE m.class_id = $1 AND m.user_id = $2 FOR SHARE OF u`, [classId, memberId],
    );
    if (!member || (!classroom.role && user.role !== 'admin')) throw new HttpError(404, '클래스 구성원을 찾을 수 없습니다.');
    if (request.method === 'DELETE') {
      if (member.role === 'owner') throw new HttpError(400, '소유권을 넘긴 후 클래스에서 나갈 수 있습니다.');
      if (user.id !== memberId && !(classroom.canAdminister || (classroom.canManage && member.role === 'student'))) {
        throw new HttpError(403, '이 구성원을 삭제할 수 없습니다.');
      }
      // Leaving, or being removed, also clears the old join request, so a public
      // class shows "가입 신청" again rather than an approval that no longer holds.
      await client.query('DELETE FROM class_members WHERE class_id = $1 AND user_id = $2', [classId, memberId]);
      await client.query('DELETE FROM class_join_requests WHERE class_id = $1 AND user_id = $2', [classId, memberId]);
      return;
    }
    if (!classroom.canAdminister) throw new HttpError(403, '클래스 소유자 권한이 필요합니다.');
    // The owner decides who teaches: a student can be made a teacher and back.
    if (input.role !== 'owner') {
      if (member.role === 'owner') throw new HttpError(400, '소유자의 역할은 소유권을 넘겨서 바꿉니다.');
      await client.query('UPDATE class_members SET role = $3 WHERE class_id = $1 AND user_id = $2', [classId, memberId, input.role]);
      return;
    }
    if (member.role !== 'teacher' || member.status !== 'active') throw new HttpError(400, '활성 공동 교사에게만 소유권을 넘길 수 있습니다.');
    await checkOwnershipCapacity(client, memberId);
    await client.query("UPDATE class_members SET role = 'teacher' WHERE class_id = $1 AND role = 'owner'", [classId]);
    await client.query("UPDATE class_members SET role = 'owner' WHERE class_id = $1 AND user_id = $2", [classId, memberId]);
  });
  return json({ ok: true });
}

export async function bootstrapAdmin({ username, name, password }) {
  const normalized = usernameValue(username);
  const displayName = textField(name, '관리자 이름', { max: 80 });
  const hash = await passwordHash(password);
  const { rows: [administrator] } = await query(
    `INSERT INTO users (username, name, password_hash, role, status) VALUES ($1, $2, $3, 'admin', 'active')
     ON CONFLICT (username) DO NOTHING RETURNING id`,
    [normalized, displayName, hash],
  );
  if (administrator) return true;
  const { rows: [existing] } = await query('SELECT role, status FROM users WHERE username = $1', [normalized]);
  if (existing.role !== 'admin' || existing.status !== 'active') throw new Error('The bootstrap username is already in use.');
  return false;
}

export async function routes(ctx, parts) {
  const request = ctx.request ?? ctx;
  const [section, id, action, resource] = parts;
  const method = request.method;

  if (section === 'auth') {
    if (parts.length === 2) {
      if (id === 'me' && method === 'GET') return json({ user: await currentUser(request), signupApproval: signupApproval() });
      if (id === 'signup' && method === 'POST') return signup(request);
      if (id === 'invite-preview' && method === 'POST') return previewInvite(request);
      if (id === 'login' && method === 'POST') return login(request);
      if (id === 'logout' && method === 'POST') return logout(request);
      // The open app says it is still here once a minute; reading the session stamps 최근 접속.
      if (id === 'ping' && method === 'POST') return json({ signedIn: Boolean(await currentUser(request)) });
      if (id === 'password' && method === 'POST') return changePassword(request);
      if (id === 'invitations' && method === 'GET') {
        const user = await requireUser(request);
        const { rows } = await query(
          `SELECT i.*, c.name AS class_name FROM class_invites i JOIN classes c ON c.id = i.class_id
           WHERE i.target_user_id = $1 AND ${openInvite('i')}
           AND NOT EXISTS (SELECT 1 FROM class_members m WHERE m.class_id = i.class_id AND m.user_id = $1)
           ORDER BY i.created_at DESC`, [user.id],
        );
        return json({ invites: rows.map(inviteView) });
      }
    }
    if (parts.length === 3 && id === 'invitations' && method === 'POST') {
      assertUuid(action);
      return acceptInvite(await requireUser(request), 'id', action);
    }
  }

  if (section === 'admin' && id === 'users') {
    await requireAdmin(request);
    if (parts.length === 2 && method === 'GET') {
      // Sign-up requests waiting for approval first, then the most recently active accounts.
      const { rows } = await query(
        `SELECT u.*, ${onlineColumn} FROM users u
          ORDER BY (u.status = 'pending') DESC, u.last_seen_at DESC NULLS LAST, u.created_at DESC, u.id`,
      );
      return json({ users: rows.map(adminUserView) });
    }
    if (parts.length === 2 && method === 'POST') return createUsers(request);
    if (parts.length === 4 && resource === 'learning' && method === 'GET') {
      assertUuid(action);
      return adminLearning(request, action);
    }
    if (parts.length === 3 && method === 'GET') return adminUserDetail(action);
    if (parts.length === 3 && method === 'PATCH') return modifyUser(request, action);
    if (parts.length === 3 && method === 'DELETE') return deleteUser(action);
  }

  if (section !== 'classes') return undefined;
  // An MCP call passes the token's account as ctx.user; a browser request signs in with its cookie.
  const signedIn = () => ctx.user ?? requireUser(request);
  if (parts.length === 1) {
    const user = await signedIn();
    if (method === 'GET') {
      const classes = await listClasses(user, { search: new URL(request.url).searchParams.get('search') ?? '' });
      return json({ classes: await classTodos(user, classes) });
    }
    if (method === 'POST') return createClass(request, user);
  }
  if (parts.length === 2) {
    const user = await signedIn();
    if (id === 'accept-invite' && method === 'POST') {
      const input = await readRecord(request);
      return acceptInvite(user, 'token', digest(inviteToken(input.token)));
    }
    if (method === 'GET') {
      const classroom = await classById(user, id);
      if (classroom.visibility === 'private' && !classroom.role && user.role !== 'admin') throw new HttpError(404, '클래스를 찾을 수 없습니다.');
      return json({ class: classroom });
    }
    if (method === 'PATCH') {
      const input = await readRecord(request);
      const classroom = await transaction(async client => {
        await lockClass(client, id);
        const current = await requireClass(user, id, { owner: true }, client);
        const fields = classroomFields(input, current);
        const { rows: [changed] } = await client.query('UPDATE classes SET name = $1, description = $2, visibility = $3, subject = $4, color = $5 WHERE id = $6 RETURNING *', [...fields, id]);
        // Anyone may join an open class, so requests still waiting are let in.
        if (changed.visibility === 'open') {
          const { rows: waiting } = await client.query("SELECT user_id FROM class_join_requests WHERE class_id = $1 AND status = 'pending'", [id]);
          if (waiting.length) await admitStudents(client, id, waiting.map(row => row.user_id));
        }
        return classView({ ...changed, member_role: current.role }, user);
      });
      return json({ class: classroom });
    }
    if (method === 'DELETE') return deleteClass(request, user, id);
  }

  if (!['join', 'members', 'requests', 'invites'].includes(action)) return undefined;
  assertUuid(id);
  const user = await signedIn();
  if (parts.length === 3) {
    if (action === 'join' && method === 'POST') return joinClass(user, id);
    if (action === 'members' && method === 'GET') return membersOverview(user, id);
    if (action === 'invites' && method === 'POST') return createInvite(request, user, id);
    if (action === 'invites' && method === 'GET') {
      const classroom = await requireClass(user, id, { teacher: true });
      const { rows } = await query(
        `SELECT i.*, u.username AS target_username FROM class_invites i LEFT JOIN users u ON u.id = i.target_user_id
         WHERE i.class_id = $1 AND ($2 OR i.role = 'student') ORDER BY i.created_at DESC`, [id, classroom.canAdminister],
      );
      return json({ invites: rows.map(inviteView) });
    }
  }
  if (parts.length === 4) {
    if (action === 'requests' && method === 'PATCH') return decideRequest(request, user, id, resource);
    if (action === 'members' && ['PATCH', 'DELETE'].includes(method)) return editMember(request, user, id, resource);
    if (action === 'invites' && method === 'DELETE') {
      assertUuid(resource);
      await transaction(async client => {
        await lockClass(client, id);
        const classroom = await requireClass(user, id, { teacher: true }, client);
        await client.query("DELETE FROM class_invites WHERE id = $1 AND class_id = $2 AND ($3 OR role = 'student')", [resource, id, classroom.canAdminister]);
      });
      return json({ ok: true });
    }
  }
  return undefined;
}
