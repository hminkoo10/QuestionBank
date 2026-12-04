import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getActiveUser, listClasses, requireClass, requireUser } from './accounts.js';
import { HttpError, json, query, readJson } from './db.js';
import { routes as exams } from './exams.js';
import { routes as materials } from './materials.js';

const versions = new Set(['2025-11-25', '2025-06-18', '2025-03-26']);
const latestVersion = '2025-11-25';
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const idSchema = { type: 'string', format: 'uuid' };
const text = { type: 'string' };
const visibility = { type: 'boolean' };
const pdfLimit = 10 * 1024 * 1024;

const cardSchema = {
  type: 'object',
  required: ['front', 'back'],
  properties: { id: idSchema, front: text, back: text, frontImage: text, backImage: text, pronunciation: text, example: text },
};
const materialSchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['cards', 'pdf', 'link', 'passage', 'assignment', 'notice'] },
    title: text,
    description: text,
    content: text,
    url: text,
    cards: { type: 'array', items: cardSchema },
    studyGoal: {
      anyOf: [{
        type: 'object',
        required: ['minMastered'],
        properties: {
          minMastered: { type: 'integer', minimum: 1, maximum: 500 },
          dueAt: { type: 'string', format: 'date-time' },
        },
      }, { type: 'null' }],
    },
    dueAt: { type: 'string', format: 'date-time' },
    points: { type: 'number', minimum: 0.01, maximum: 10000, description: 'Assignment points, up to two decimal places (e.g. 2.5).' },
    allowLate: visibility,
  },
};

const examSchema = {
  type: 'object',
  required: ['title', 'subject'],
  properties: {
    title: text,
    subject: { type: 'string', enum: ['국어', '영어', '수학', '사회', '과학', '프로그래밍'] },
    description: text,
    settings: {
      type: 'object',
      properties: {
        mode: {
          type: 'string', enum: ['exam', 'practice'], default: 'exam',
          description: '"exam" (시험) uses maxAttempts and release. "practice" (모의시험) lets students retake freely (up to 100 attempts each), shows score, answers and explanations right after each submission, and defaults to no time limit; opensAt/closesAt stay optional.',
        },
        durationMinutes: { type: 'integer', minimum: 0, maximum: 720, description: 'Time limit in minutes; 0 means none. Defaults to 60, or 0 for practice exams.' },
        opensAt: text, closesAt: text,
        maxAttempts: { type: 'integer', minimum: 1, maximum: 50, description: 'Attempts per student for mode "exam"; ignored for practice exams.' },
        shuffleQuestions: visibility, shuffleChoices: visibility,
        release: { type: 'string', enum: ['immediate', 'deadline', 'manual'], description: 'When students see answers for mode "exam". Practice exams always use "immediate".' },
        aiGrading: { type: 'boolean', description: 'Essays are graded by the AI against each question\'s rubric after submission (needs the AI helper turned on by an administrator). Teachers can change any grade.' },
        oneByOne: { type: 'boolean', default: true, description: 'Practice exams only: students may take it 한 문제씩 (each question graded, with its key and explanation, as soon as they move on), and switch to or from that mode mid-attempt. Set false to offer only the whole exam at once.' },
      },
    },
    passages: {
      type: 'array',
      items: { type: 'object', properties: { id: text, title: text, content: text } },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['type', 'prompt'],
        properties: {
          id: text, prompt: text, points: { type: 'number', minimum: 0.01, maximum: 100, description: 'Question points, up to two decimal places (e.g. 2.5).' }, explanation: text, passageId: text, imageUrl: text,
          passage: { type: 'string', description: 'Passage printed under this question only. Use passages + passageId for a passage several questions share.' },
          inlineChoices: { type: 'boolean', description: 'Choices are ①…⑤ marks inside the prompt or passage (e.g. ①__that__); choice texts may be empty and are never shuffled.' },
          rubric: { type: 'string', description: 'Essay only: the grading criteria the AI grades against (e.g. "핵심 개념 언급 2점, 근거 제시 2점, 결론 1점"). Students never see it.' },
          type: { type: 'string', enum: ['single', 'multiple', 'short', 'essay', 'code'] },
          choices: { type: 'array', items: text },
          correct: { type: 'array', items: { anyOf: [text, { type: 'integer', minimum: 0 }] } },
          table: { type: 'array', items: { type: 'array', items: text } },
          language: text,
          testCases: { type: 'array', items: { type: 'object', properties: { input: text, output: text } } },
        },
      },
    },
  },
};

function tool(name, description, method, scope, options = {}) {
  const { item = false, action = [], properties = {}, required = [], payload } = options;
  const ids = scope ? { classId: idSchema, ...(item ? { id: idSchema } : {}) } : {};
  const idKeys = Object.keys(ids);
  return {
    schema: {
      name,
      description,
      inputSchema: {
        type: 'object',
        properties: { ...ids, ...properties },
        required: [...idKeys, ...required],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: method === 'GET', destructiveHint: method === 'DELETE', openWorldHint: false },
    },
    method, scope, item, action, required: [...idKeys, ...required], payload,
  };
}

const tools = [
  tool('classes_list', 'Manageable classes for the authenticated teacher or administrator.', 'GET', null, {
    properties: { search: text },
  }),
  tool('materials_list', 'List material summaries in a managed class, including drafts.', 'GET', 'materials'),
  tool('materials_get', 'Read a class material with its complete contents.', 'GET', 'materials', { item: true }),
  tool('materials_create', 'Create an unpublished deck, PDF record, link, passage, assignment, or notice.', 'POST', 'materials', {
    properties: { material: { ...materialSchema, required: ['type', 'title'] } },
    required: ['material'], payload: (args) => args.material,
  }),
  tool('materials_update', 'Update the provided material fields. Cards are replaced if provided. Preserve card IDs to keep review progress.', 'PATCH', 'materials', {
    item: true, properties: { material: materialSchema }, required: ['material'], payload: (args) => args.material,
  }),
  tool('materials_publish', 'Publish or unpublish material in its class.', 'POST', 'materials', {
    item: true, action: ['publish'], properties: { published: visibility },
    required: ['published'], payload: (args) => ({ published: args.published }),
  }),
  tool('materials_duplicate', 'Duplicate a material as a new draft with a separate card or file copy and no student records.', 'POST', 'materials', {
    item: true, action: ['duplicate'],
  }),
  tool('materials_import_cards', 'Append CSV or tab-separated rows to a flashcard deck. Columns are front, back, pronunciation, front image, back image, example sentence; a header row (front, back, example, ...) may name them in any order.', 'POST', 'materials', {
    item: true, action: ['cards', 'import'], properties: { text }, required: ['text'], payload: (args) => ({ text: args.text }),
  }),
  tool('materials_upload_pdf', 'Attach a PDF to a PDF material by providing its filename and base64 data.', 'POST', 'materials', {
    item: true, action: ['upload'], properties: { fileName: text, base64: text },
    required: ['fileName', 'base64'],
    payload: ({ fileName, base64 }) => pdfForm(fileName, base64),
  }),
  tool('materials_delete', 'Permanently delete a managed material and its dependent files or learner progress.', 'DELETE', 'materials', { item: true }),
  tool('exams_list', 'List exams in a managed class.', 'GET', 'exams'),
  tool('exams_get', 'Read a full exam with questions, answer key and settings for editing.', 'GET', 'exams', { item: true }),
  tool('exams_create', 'Compose a new draft exam directly in a managed class. Set settings.mode to "practice" for a 모의시험 students may retake freely. Text fields accept $math$, `code`, __underline__, **bold**, [[boxed word]] ([[   ]] for an empty box to fill), ^^드러냄표^^ (a dot over each letter) and fenced blocks: ```보기 for a <보기> box, ```박스 for a plain box (```박스 자료 titles it <자료>), ```[A] for a bracket down the right of part of a passage labelled [A], ```가운데 / ```오른쪽 for centred or right-aligned lines (a poem title or its source), ```그래프 for a graph drawn as on a CSAT paper, one item a line (y = x^2 - 2x, 이름 y=f(x) · y = \\frac{1}{x} (x > 0), 끝점 · x = 1, 점선 · 점 A(1, -1), 보조선 · 빈점 (2, 1) · 선분 A B · 직선 (0, 1) (2, 3) · 원 (0, 0), 2 · 색칠 x^2, 0, 0 ≤ x ≤ 2 · 글자 (3, 4) y=g(x) · x: -2 ~ 4 · y: -1 ~ 5 · 격자 · 눈금). A fence with a language (```python, ```c, ```java, ```javascript …; ```python main.py names the tab) is drawn as a code editor with line numbers and colours; ```출력 / ```입력 as a terminal for program output or input; a bare ``` fence stays a plain box.', 'POST', 'exams', {
    properties: { exam: examSchema }, required: ['exam'], payload: (args) => args.exam,
  }),
  tool('exams_update', 'Replace an exam draft with the full updated exam. Read the existing exam before editing.', 'PUT', 'exams', {
    item: true, properties: { exam: examSchema }, required: ['exam'], payload: (args) => args.exam,
  }),
  tool('exams_publish', 'Freeze and publish an exam in a managed class.', 'POST', 'exams', { item: true, action: ['publish'] }),
  tool('exams_unpublish', 'Return a published exam to draft if no student has started it.', 'POST', 'exams', { item: true, action: ['unpublish'] }),
  tool('exams_duplicate', 'Copy an exam into a new draft in the same managed class.', 'POST', 'exams', { item: true, action: ['duplicate'] }),
  tool('exams_delete', 'Permanently delete a draft exam.', 'DELETE', 'exams', { item: true }),
];

function tokenDigest(value) {
  return createHash('sha256').update(value).digest();
}

// Any account may hold MCP tokens; each tool still checks that the class is one the
// account teaches.
function teacher(user) {
  return user;
}

async function tokenRoutes(request, id) {
  const user = teacher(await requireUser(request));
  if (!id && request.method === 'GET') {
    const { rows } = await query(
      `SELECT id, label, created_at AS "createdAt", last_used_at AS "lastUsedAt"
       FROM mcp_tokens WHERE user_id=$1 ORDER BY created_at DESC, id`, [user.id],
    );
    return json({ tokens: rows });
  }

  if (!id && request.method === 'POST') {
    const body = await readJson(request);
    const label = typeof body?.label === 'string' ? body.label.trim() : '';
    if (!label || label.length > 80) throw new HttpError(400, '토큰 이름을 1~80자로 입력해 주세요.');
    const token = 'qbmcp_' + randomBytes(32).toString('base64url');
    const { rows: [row] } = await query(
      `INSERT INTO mcp_tokens (id, user_id, digest, label, credential_epoch) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, label, created_at AS "createdAt"`, [randomUUID(), user.id, tokenDigest(token), label, user.credentialEpoch],
    );
    const response = json({ ...row, token }, 201);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  if (id && request.method === 'DELETE') {
    if (!uuidPattern.test(id)) throw new HttpError(400, '올바른 토큰 식별자를 입력해 주세요.');
    const { rowCount } = await query('DELETE FROM mcp_tokens WHERE id=$1 AND user_id=$2', [id, user.id]);
    if (!rowCount) throw new HttpError(404, 'MCP 토큰을 찾을 수 없습니다.');
    return json({ deleted: true });
  }
  throw new HttpError(405, '지원하지 않는 요청 방식입니다.');
}

async function authenticate(request) {
  const match = request.headers.get('authorization')?.match(/^Bearer (qbmcp_[A-Za-z0-9_-]{43})$/i);
  if (!match) return null;
  const { rows } = await query('SELECT id, user_id, credential_epoch FROM mcp_tokens WHERE digest=$1', [tokenDigest(match[1])]);
  if (!rows.length) return null;
  try {
    const user = teacher(await getActiveUser(rows[0].user_id));
    if (user.credentialEpoch !== rows[0].credential_epoch) return null;
    await query(
      `UPDATE mcp_tokens SET last_used_at=now() WHERE id=$1
       AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`, [rows[0].id],
    );
    return user;
  } catch (error) {
    if (error instanceof HttpError && [401, 403].includes(error.status)) return null;
    throw error;
  }
}

function rpc(id, result) {
  return json({ jsonrpc: '2.0', id, result });
}

function rpcError(id, code, message, status = 200) {
  return json({ jsonrpc: '2.0', id, error: { code, message } }, status);
}

function toolOutput(data, error = false) {
  return {
    content: [{ type: 'text', text: error ? data : JSON.stringify(data) }],
    ...(error ? { isError: true } : { structuredContent: data }),
  };
}

function pdfForm(fileName, base64) {
  if (typeof fileName !== 'string' || !fileName || fileName.length > 150 ||
      typeof base64 !== 'string' || base64.length > Math.ceil(pdfLimit / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4) {
    throw new HttpError(400, 'A filename and base64 PDF of at most 10MB are required.');
  }
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(base64, 'base64')], { type: 'application/pdf' }), fileName);
  return form;
}

async function callTool(user, params, request) {
  const action = tools.find((candidate) => candidate.schema.name === params?.name);
  if (!action) return null;
  const args = params.arguments ?? {};
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      action.required.some((field) => !Object.hasOwn(args, field)) ||
      Object.keys(args).some((field) => !Object.hasOwn(action.schema.inputSchema.properties, field))) {
    return toolOutput('Required tool arguments are missing or unexpected arguments were provided.', true);
  }

  if (!action.scope) {
    const search = typeof args.search === 'string' ? args.search.slice(0, 120) : '';
    try {
      return toolOutput({ classes: await listClasses(user, { search, manageable: true }) });
    } catch (error) {
      if (error instanceof HttpError) return toolOutput(error.message, true);
      throw error;
    }
  }

  if (typeof args.classId !== 'string' || !uuidPattern.test(args.classId) ||
      (action.item && (typeof args.id !== 'string' || !uuidPattern.test(args.id)))) {
    return toolOutput('classId and id must be UUID strings.', true);
  }

  const segments = ['classes', args.classId, action.scope];
  if (action.item) segments.push(args.id);
  segments.push(...action.action);
  try {
    await requireClass(user, args.classId, { teacher: true });
    const payload = action.payload?.(args);
    const body = payload instanceof FormData ? payload : JSON.stringify(payload);
    const headers = typeof body === 'string' ? { 'Content-Type': 'application/json' } : {};
    const subRequest = new Request(new URL(`/api/${segments.join('/')}`, request.url),
      { method: action.method, headers, body });
    const handler = action.scope === 'materials' ? materials : exams;
    const response = await handler({ request: subRequest, user }, segments);
    if (!response || !response.ok) {
      return toolOutput('The class content operation could not be completed.', true);
    }
    return toolOutput(await response.json());
  } catch (error) {
    if (error instanceof HttpError) return toolOutput(error.message, true);
    throw error;
  }
}

function originAllowed(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const configured = process.env.APP_ORIGIN || process.env.APP_URL;
  try {
    const expected = configured ? new URL(configured).origin : new URL(request.url).origin;
    return origin === expected;
  } catch {
    return false;
  }
}

async function protocol(request) {
  if (!originAllowed(request)) return rpcError(null, -32001, 'Origin denied.', 403);
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }

  const user = await authenticate(request);
  if (!user) {
    return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="QuestionBank"' } });
  }
  const declaredVersion = request.headers.get('mcp-protocol-version');
  if (declaredVersion && !versions.has(declaredVersion)) {
    return rpcError(null, -32600, 'Unsupported MCP protocol version.', 400);
  }

  let body;
  try {
    body = await readJson(request, { maxBytes: 14 * 1024 * 1024 });
  } catch (error) {
    if (error instanceof HttpError && error.status < 500) {
      return rpcError(null, -32700, 'Unreadable JSON request.', error.status);
    }
    throw error;
  }
  if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string' ||
      (body.id != null && !['string', 'number'].includes(typeof body.id))) {
    return rpcError(null, -32600, 'Invalid JSON-RPC request.', 400);
  }

  if (!Object.hasOwn(body, 'id')) return new Response(null, { status: 202 });
  const { id, method, params } = body;
  if (method === 'initialize') {
    const proposedVersion = params?.protocolVersion;
    return rpc(id, {
      protocolVersion: versions.has(proposedVersion) ? proposedVersion : latestVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'questionbank', version: '1.0.0' },
    });
  }
  if (method === 'ping') return rpc(id, {});
  if (method === 'tools/list') return rpc(id, { tools: tools.map((item) => item.schema) });
  if (method === 'tools/call') {
    const result = await callTool(user, params, request);
    return result ? rpc(id, result) : rpcError(id, -32602, 'Unknown tool.');
  }
  return rpcError(id, -32601, 'Method not found.');
}

export async function routes({ request }, parts) {
  const [scope, action, id, extra] = parts;
  if (scope !== 'mcp') return;
  if (action === 'tokens' && !extra) return tokenRoutes(request, id);
  if (!action) return protocol(request);
  throw new HttpError(404, 'MCP 경로를 찾을 수 없습니다.');
}
