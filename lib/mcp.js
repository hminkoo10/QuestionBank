import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getActiveUser, listClasses, requireClass, requireUser } from './accounts.js';
import { HttpError, json, query, readJson } from './db.js';
import { routes as accounts } from './accounts.js';
import { routes as notices } from './class-notices.js';
import { CLASS_COLORS, CLASS_SUBJECTS } from './class-themes.js';
import { examPdfLimit } from './exam-documents.js';
import { graphSvg, parseGraph } from './exam-graph.js';
import { graphPng } from './exam-pdf.js';
import { routes as exams } from './exams.js';
import { routes as materials } from './materials.js';
import { rateLimit } from './rate-limit.js';
import { storageQuotaError } from './storage-quota.js';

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

const noticeSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', maxLength: 120 },
    body: { type: 'string', maxLength: 2000, description: 'Plain text; line breaks are kept.' },
    important: { type: 'boolean', description: 'Pinned first and marked 중요.' },
    visible: { type: 'boolean', description: 'false hides the notice from students without deleting it.' },
    endsAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }], description: 'When the notice takes itself down; null for never.' },
  },
};

// How exam text is written; the editor, the attempt screen and the PDF all read it.
const markupGuide = 'Text fields (prompt, passage, choices, explanation, passages[].content) accept $math$ (LaTeX; fractions, sums and limits print large as on a CSAT paper), `code`, __underline__, **bold**, [[boxed word]] ([[   ]] for an empty box to fill), ^^드러냄표^^ (a dot over each letter) and fenced blocks: ```보기 for a <보기> box, ```박스 for a plain box (```박스 자료 titles it <자료>), ```[A] for a bracket down the right of a passage region labelled [A] (```[A] 왼쪽 places it on the left), ```가운데 / ```오른쪽 for centred or right-aligned lines (a poem title or its source), ```그래프 for a graph drawn as on a CSAT paper, one item a line (y = x^2 - 2x, 이름 y=f(x) · y = \\frac{1}{x} (x > 0), 끝점 · x = 1, 점선 · 점 A(1, -1), 보조선 · 빈점 (2, 1) · 선분 A B · 직선 (0, 1) (2, 3) · 원 (0, 0), 2 · 색칠 x^2, 0, 0 ≤ x ≤ 2 · 글자 (3, 4) y=g(x) · x: -2 ~ 4 · y: -1 ~ 5 · 격자 · 눈금); check a graph with graph_preview before saving it. A fence with a language (```python, ```c, ```java, ```javascript …; ```python main.py names the tab) is drawn as a code editor with line numbers and colours; ```출력 / ```입력 as a terminal for program output or input; a bare ``` fence stays a plain box. A question\'s picture (imageUrl) and table are centred under it.';

const examSchema = {
  type: 'object',
  required: ['title', 'subject'],
  properties: {
    title: text,
    subject: { type: 'string', enum: ['국어', '영어', '수학', '사회', '과학', '프로그래밍'] },
    subjectLabel: { type: 'string', description: 'Detailed subject shown with the subject, e.g. "수학Ⅱ" or "언어와 매체".' },
    format: {
      type: 'string', enum: ['authored', 'pdf'], default: 'authored',
      description: 'In "authored" exams, write the questions here. For "pdf", upload the question PDF with exams_upload_document. For online grading, add a row for each question; leave questions empty to publish the files alone.',
    },
    description: text,
    paper: {
      type: 'object',
      description: 'PDF 양식 of an authored exam\'s question paper; every text is optional. style "mock" (모의고사형, the default): heading over the title, grade in a rounded tab (e.g. "고 1"), subtitle under "과학탐구 영역(subjectLabel)", quote boxed under the first page\'s notes. style "school" (정기시험형): a header on every page with heading, date ("2026년 12월 11일"), target ("1학년 1반~6반"), 과목명, code (과목코드) and the approval boxes; grade at the foot ("1학년"); quote boxed after "- 끝 -". style "csat" (수능형): the CSAT masthead. The description prints as ※ notes; the writer, 초판 and 발행 (제 N판) come from publications.',
      properties: {
        style: { type: 'string', enum: ['mock', 'school', 'csat'] },
        heading: text, grade: text, subtitle: text, date: text, target: text, code: text, quote: text,
        approvals: { type: 'array', maxItems: 6, items: text, description: 'school: the approval box names; defaults to 담당, 부장, 교감, 교장; [] for none.' },
      },
    },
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
        release: { type: 'string', enum: ['immediate', 'deadline', 'manual'], description: 'When students see answers and explanations. "manual" waits for exams_release. Online practice exams always use "immediate".' },
        aiGrading: { type: 'boolean', description: 'AI grades essays after submission or when a student checks a question in one-by-one practice. Requires the site AI helper. Teachers can change any grade.' },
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
          id: text, prompt: text, points: { type: 'number', minimum: 0.01, maximum: 100, description: 'Question points, up to two decimal places (e.g. 2.5).' }, explanation: text, passageId: text,
          imageUrl: { type: 'string', description: 'A picture shown centred under the question: data:image/png|jpeg|webp|gif;base64,… (about 370KB at most). For a graph of a function prefer a ```그래프 block in the prompt.' },
          number: { type: 'string', description: 'The number printed for the question (PDF exams; defaults to its position).' },
          page: { type: 'integer', minimum: 1, description: 'PDF exams: the page of the question PDF the question is on.' },
          passage: { type: 'string', description: 'Passage printed under this question only. Use passages + passageId for a passage several questions share.' },
          inlineChoices: { type: 'boolean', description: 'Choices are ①…⑤ marks inside the prompt or passage (e.g. ①__that__); choice texts may be empty and are never shuffled.' },
          partialCredit: { type: 'boolean', description: 'Essays only. true awards points for individual rubric criteria and requires a rubric at publication. false limits AI scores to zero or full marks. Omit to retain legacy essay grading.' },
          rubric: { type: 'string', description: 'Essay grading criteria. For partial credit, specify what earns each share of the points (for example, "핵심 개념 언급 2점, 근거 제시 2점, 결론 1점"). Visible to teachers.' },
          type: { type: 'string', enum: ['single', 'multiple', 'short', 'essay', 'code'], description: 'single: one answer (or several accepted, 중복 정답); multiple: choose all; short: a word or number; essay: written, graded by hand or AI; code: JavaScript solve(input) checked by testCases.' },
          choices: { type: 'array', items: text },
          correct: { type: 'array', items: { anyOf: [text, { type: 'integer', minimum: 0 }] }, description: 'single/multiple: 0-based choice indexes. A "single" question with several indexes accepts any one of them (중복 정답); "multiple" needs exactly all of them. short: accepted answers (any one matches). Empty: graded by hand.' },
          table: { type: 'array', items: { type: 'array', items: text }, description: 'A table under the question, row by row; the first row is its header.' },
          language: text,
          testCases: { type: 'array', items: { type: 'object', properties: { input: text, output: text } } },
        },
      },
    },
  },
};

const statusFilter = { type: 'string', enum: ['draft', 'published'], description: 'Only drafts (초안) or only published items (게시됨); all when left out.' };
// A list narrowed to one status, with a count of each so the rest are not mistaken for missing.
function onlyStatus(data, key, status) {
  const items = data[key] ?? [];
  const counts = { draft: items.filter((item) => item.status === 'draft').length, published: items.filter((item) => item.status === 'published').length };
  return { ...data, [key]: status ? items.filter((item) => item.status === status) : items, counts };
}

const pdfKind = { type: 'string', enum: ['question', 'answer', 'explanation'], description: '"question" (문제지), "answer" (정답지) or "explanation" (해설지).' };
const base64Pdf = { type: 'string', description: 'The PDF file, base64-encoded.' };
const classFields = {
  name: text,
  description: text,
  visibility: { type: 'string', enum: ['private', 'public', 'open'], description: '"private" (비공개): invitation only. "public" (일부 공개): found in search, a teacher approves each join request. "open" (공개): anyone joins at once.' },
  subject: { anyOf: [{ type: 'string', enum: CLASS_SUBJECTS.map(subject => subject.key) }, { type: 'null' }], description: `The class's subject icon (${CLASS_SUBJECTS.map(subject => `${subject.key} ${subject.label}`).join(', ')}); null guesses it from the name.` },
  color: { anyOf: [{ type: 'string', enum: Object.keys(CLASS_COLORS) }, { type: 'null' }], description: 'The class colour; null follows the subject.' },
};
const gradeSchema = {
  type: 'object',
  additionalProperties: {
    type: 'object', required: ['score'],
    properties: { score: { type: 'number', minimum: 0 }, feedback: { type: 'string', maxLength: 5000 } },
  },
  description: 'Question id → { score (0 to the question\'s points, two decimals), feedback }. Questions left out keep their grade.',
};

// A tool calls one of the app's own API routes as the token's account, so it does exactly what the
// same button does on the site, with the same checks. `path(args)` is the route under /api (default:
// classes/{classId}/{scope}/{id}/{action…}), `search(args)` its query, `handler` the routes module
// that answers ('materials', 'exams' or 'classes'), `output` how the answer becomes the tool's result
// ('json', or 'file' for a PDF), `shape(data, request, args)` adjusts JSON, and `run` replaces the route.
function tool(name, description, method, scope, options = {}) {
  const { item = false, action = [], properties = {}, required = [], classless = false, ...rest } = options;
  const ids = scope && !classless ? { classId: idSchema, ...(item ? { id: idSchema } : {}) } : {};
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
    method, scope, item, action, classless, required: [...idKeys, ...required], handler: scope, output: 'json', ...rest,
  };
}

const inviteLink = (request, token) => `${appOrigin(request)}/#invite=${encodeURIComponent(token)}`;

const tools = [
  tool('classes_list', 'Manageable classes for the authenticated teacher or administrator.', 'GET', null, {
    properties: { search: text },
    run: async (user, args) => ({ classes: await listClasses(user, { search: typeof args.search === 'string' ? args.search.slice(0, 120) : '', manageable: true }) }),
  }),
  tool('classes_get', 'Read a class: name, description, visibility, subject, colour and your role in it.', 'GET', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId],
  }),
  tool('classes_create', 'Open a new class; you become its owner (its first teacher).', 'POST', 'classes', {
    classless: true, handler: 'classes', path: () => ['classes'],
    properties: { class: { type: 'object', required: ['name'], properties: classFields } }, required: ['class'], payload: (args) => args.class,
  }),
  tool('classes_update', 'Change a class\'s name, description, visibility, subject or colour (owner only). Making it "open" admits everyone waiting.', 'PATCH', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId],
    properties: { class: { type: 'object', properties: classFields } }, required: ['class'], payload: (args) => args.class,
  }),
  tool('classes_delete', 'Permanently delete a class with all its materials, exams and records (owner or administrator). Ask the user first; confirmName must be the class\'s exact name.', 'DELETE', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId],
    properties: { confirmName: text }, required: ['confirmName'], payload: (args) => ({ confirm: args.confirmName }),
  }),
  tool('classes_members', 'List a class\'s members (owner, teachers, students) and the join requests waiting for approval.', 'GET', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId, 'members'],
  }),
  tool('classes_member_role', 'Make a member a student or a teacher, or hand the class to a teacher as its owner (owner only).', 'PATCH', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId, 'members', args.userId],
    properties: { userId: idSchema, role: { type: 'string', enum: ['student', 'teacher', 'owner'] } }, required: ['userId', 'role'],
    payload: (args) => ({ role: args.role }),
  }),
  tool('classes_member_remove', 'Remove a member from a class (teachers remove students; the owner removes anyone but themselves).', 'DELETE', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId, 'members', args.userId],
    properties: { userId: idSchema }, required: ['userId'],
  }),
  tool('classes_request_decide', 'Approve or reject a join request (userId from classes_members requests).', 'PATCH', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId, 'requests', args.userId],
    properties: { userId: idSchema, status: { type: 'string', enum: ['approved', 'rejected'] } }, required: ['userId', 'status'],
    payload: (args) => ({ status: args.status }),
  }),
  tool('classes_invites_list', 'List a class\'s invitation links that are still open.', 'GET', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId, 'invites'],
  }),
  tool('classes_invite_create', 'Make an invitation link to join the class as a student (or, for the owner, as a teacher). With username it is for that account only, single use. Returns the link to share.', 'POST', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId, 'invites'],
    properties: {
      role: { type: 'string', enum: ['student', 'teacher'], default: 'student' },
      username: { type: 'string', description: 'Only this account may use it.' },
      expiresInHours: { type: 'integer', minimum: 1, maximum: 720, description: 'Default 168 (72 with username).' },
      maxUses: { type: 'integer', minimum: 1, maximum: 1000 },
    },
    payload: ({ role, username, expiresInHours, maxUses }) => ({ role, username, expiresInHours, maxUses }),
    shape: (data, request) => ({ invite: { ...data.invite, token: undefined, link: inviteLink(request, data.invite.token) } }),
  }),
  tool('classes_invite_delete', 'Close an invitation link.', 'DELETE', 'classes', {
    handler: 'classes', path: (args) => ['classes', args.classId, 'invites', args.inviteId],
    properties: { inviteId: idSchema }, required: ['inviteId'],
  }),

  tool('materials_list', 'List material summaries in a managed class. Each has status "draft" (초안: students cannot see it) or "published" (게시됨: students see it); filter with status.', 'GET', 'materials', {
    properties: { status: statusFilter }, shape: (data, request, args) => onlyStatus(data, 'materials', args.status),
  }),
  tool('materials_get', 'Read a class material with its complete contents and its status: "draft" (초안, hidden from students) or "published" (게시됨).', 'GET', 'materials', { item: true }),
  tool('materials_create', 'Create a deck, PDF record, link, passage, assignment, or notice as a draft (초안), which students do not see until materials_publish.', 'POST', 'materials', {
    properties: { material: { ...materialSchema, required: ['type', 'title'] } },
    required: ['material'], payload: (args) => args.material,
  }),
  tool('materials_update', 'Update the provided material fields. Cards are replaced if provided. Preserve card IDs to keep review progress. A published material shows the change to students at once; a draft stays hidden.', 'PATCH', 'materials', {
    item: true, properties: { material: materialSchema }, required: ['material'], payload: (args) => args.material,
  }),
  tool('materials_publish', 'published true: publish the material (게시: students see it, and the class is told). published false: take it back to a draft (초안) students cannot see.', 'POST', 'materials', {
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
  tool('materials_download_pdf', 'Download the PDF attached to a PDF material.', 'GET', 'materials', { item: true, action: ['file'], output: 'file' }),
  tool('materials_deck_report', 'A flashcard deck\'s study report: each student\'s progress by mode and the cards most missed.', 'GET', 'materials', { item: true, action: ['report'] }),
  tool('materials_submissions', 'An assignment\'s submissions: each student\'s answer, when it came, and its score and feedback.', 'GET', 'materials', { item: true, action: ['submissions'] }),
  tool('materials_grade_submission', 'Grade a student\'s assignment submission (score up to the assignment\'s points, two decimals).', 'PATCH', 'materials', {
    item: true, path: (args) => ['classes', args.classId, 'materials', args.id, 'submissions', args.studentId],
    properties: { studentId: idSchema, score: { type: 'number', minimum: 0 }, feedback: text }, required: ['studentId', 'score'],
    payload: ({ score, feedback }) => ({ score, feedback: feedback ?? '' }),
  }),
  tool('materials_delete', 'Permanently delete a managed material and its dependent files or learner progress.', 'DELETE', 'materials', { item: true }),
  tool('notices_list', 'List the class\'s notices (클래스 공지) shown at the top of the class page, newest first. shown says whether students see one now (visible and not past endsAt).', 'GET', 'notices'),
  tool('notices_create', 'Post a class notice (클래스 공지). Students see it at the top of the class page at once unless visible is false. title is required.', 'POST', 'notices', {
    properties: { notice: noticeSchema }, required: ['notice'], payload: (args) => args.notice,
  }),
  tool('notices_update', 'Change the provided fields of a class notice: edit it, hide or show it (visible), pin it (important), or set when it comes down (endsAt).', 'PATCH', 'notices', {
    item: true, properties: { notice: noticeSchema }, required: ['notice'], payload: (args) => args.notice,
  }),
  tool('notices_delete', 'Permanently delete a class notice.', 'DELETE', 'notices', { item: true }),
  tool('materials_reorder', 'Set the order of a class\'s materials, as teachers and students see them. ids lists every material of the class (drafts too, as materials_list gives them) once, first to last; it fails if one is missing or was added meanwhile.', 'PUT', 'materials', {
    path: (args) => ['classes', args.classId, 'materials', 'order'],
    properties: { ids: { type: 'array', items: idSchema, maxItems: 3000 } }, required: ['ids'], payload: (args) => ({ ids: args.ids }),
  }),

  tool('graph_preview', 'Draw a ```그래프 block as it will print and list any line it cannot read, before putting it in an exam. Returns the problems (line, text, message) and a PNG of the graph. source is the lines inside the fence, without the ``` lines.', 'GET', null, {
    properties: { source: { type: 'string', maxLength: 20000 } }, required: ['source'],
    run: (user, args, request) => previewGraph(user.id, args.source, request.signal),
  }),
  tool('exams_list', 'List exams in a managed class. Status "draft" (초안) is hidden from students; status "published" (게시됨) is visible to them. A published exam with unpublishedChanges true has saved edits students do not see until exams_publish. Filter with status.', 'GET', 'exams', {
    properties: { status: statusFilter }, shape: (data, request, args) => onlyStatus(data, 'exams', args.status),
  }),
  tool('exams_get', 'Read a full exam with questions, answer key and settings for editing. This is the teacher\'s working copy: with status "published", unpublishedChanges says whether it differs from the version students take (exams_publish makes it that version).', 'GET', 'exams', { item: true }),
  tool('exams_create', 'Compose a new draft exam directly in a managed class. Set settings.mode to "practice" for a 모의시험 students may retake freely. ' + markupGuide, 'POST', 'exams', {
    properties: { exam: examSchema }, required: ['exam'], payload: (args) => args.exam,
  }),
  tool('exams_update', 'Save the full updated exam as its working copy (read it with exams_get first and send every field back). On a published exam students keep taking the published version: the result shows unpublishedChanges true until exams_publish; attempts already taken keep the version they took. ' + markupGuide, 'PUT', 'exams', {
    item: true, properties: { exam: examSchema }, required: ['exam'], payload: (args) => args.exam,
  }),
  tool('exams_upload_document', 'PDF exams (format "pdf"): attach the question, answer or explanation PDF (16MB at most). The question PDF is needed before publishing.', 'POST', 'exams', {
    item: true, path: (args) => ['classes', args.classId, 'exams', args.id, 'documents', args.kind],
    properties: { kind: pdfKind, fileName: text, base64: base64Pdf }, required: ['kind', 'fileName', 'base64'],
    body: ({ fileName, base64 }) => pdfBody(fileName, base64),
  }),
  tool('exams_delete_document', 'PDF exams: remove an attached question, answer or explanation PDF from the draft.', 'DELETE', 'exams', {
    item: true, path: (args) => ['classes', args.classId, 'exams', args.id, 'documents', args.kind],
    properties: { kind: pdfKind }, required: ['kind'],
  }),
  tool('exams_publish', 'Publish an exam (게시): freeze the working copy as the version students see. A PDF exam with a question PDF and no marking rows publishes the files without online attempts.', 'POST', 'exams', { item: true, action: ['publish'] }),
  tool('exams_unpublish', 'Return a published exam to a draft (초안). Student access pauses until republication. Teachers can still review all saved attempts and grades.', 'POST', 'exams', { item: true, action: ['unpublish'] }),
  tool('exams_release', 'Show students their results, answers and explanations now (exams with release "manual").', 'POST', 'exams', { item: true, action: ['release'] }),
  tool('exams_duplicate', 'Copy an exam into a new draft in the same managed class.', 'POST', 'exams', { item: true, action: ['duplicate'] }),
  tool('exams_pdf', 'Download an exam as a PDF: "question" (문제지), "answer" (정답과 답안표) or "explanation" (해설). PDF exams return the uploaded file.', 'GET', 'exams', {
    item: true, action: ['pdf'], properties: { type: pdfKind }, search: (args) => ({ type: args.type ?? 'question' }), output: 'file',
  }),
  tool('exams_results', 'Results of an exam: every attempt (student, status, score, when) and per-question statistics; practice exams add each student\'s best and latest score.', 'GET', 'exams', { item: true, action: ['results'] }),
  tool('exams_attempt_get', 'Read one attempt in full: the questions as the student saw them, their answers, the answer key and the grades so far (attemptId from exams_results).', 'GET', 'exams', {
    item: true, path: (args) => ['classes', args.classId, 'exams', args.id, 'attempts', args.attemptId],
    properties: { attemptId: idSchema }, required: ['attemptId'],
  }),
  tool('exams_grade', 'Grade a submitted attempt by hand: scores and feedback for the questions given (essays, or to change an automatic grade). Once every question has a grade the attempt counts as graded.', 'PUT', 'exams', {
    item: true, path: (args) => ['classes', args.classId, 'exams', args.id, 'attempts', args.attemptId, 'grade'],
    properties: { attemptId: idSchema, grades: gradeSchema }, required: ['attemptId', 'grades'], payload: (args) => ({ grades: args.grades }),
  }),
  tool('exams_ai_grade', 'Ask the site\'s AI to suggest scores and feedback for an attempt\'s essays (needs the AI helper turned on by an administrator). Nothing is saved: save the grades you accept with exams_grade.', 'POST', 'exams', {
    item: true, path: (args) => ['classes', args.classId, 'exams', args.id, 'attempts', args.attemptId, 'ai-grade'],
    properties: { attemptId: idSchema, questionId: text }, required: ['attemptId'], payload: (args) => (args.questionId ? { questionId: args.questionId } : {}),
  }),
  tool('exams_delete', 'Permanently delete a draft or published exam along with its version history, PDFs, attempts and grades.', 'DELETE', 'exams', { item: true }),
  tool('exams_reorder', 'Set the order of a class\'s exams, as teachers and students see them. ids lists every exam of the class (drafts too, as exams_list gives them) once, first to last; it fails if one is missing or was added meanwhile.', 'PUT', 'exams', {
    path: (args) => ['classes', args.classId, 'exams', 'order'],
    properties: { ids: { type: 'array', items: idSchema, maxItems: 3000 } }, required: ['ids'], payload: (args) => ({ ids: args.ids }),
  }),
];

const handlers = { materials, exams, notices, classes: accounts };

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

function pdfBytes(fileName, base64, limit) {
  if (typeof fileName !== 'string' || !fileName || fileName.length > 150 ||
      typeof base64 !== 'string' || base64.length > Math.ceil(limit / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4) {
    throw new HttpError(400, `A filename and base64 PDF of at most ${limit / 1024 / 1024}MB are required.`);
  }
  return Buffer.from(base64, 'base64');
}

function pdfForm(fileName, base64) {
  const form = new FormData();
  form.append('file', new Blob([pdfBytes(fileName, base64, pdfLimit)], { type: 'application/pdf' }), fileName);
  return form;
}

// An exam PDF goes up as the editor sends it: the bytes, with the name in a header.
function pdfBody(fileName, base64) {
  const name = /\.pdf$/i.test(fileName) ? fileName : fileName + '.pdf';
  return { body: pdfBytes(name, base64, examPdfLimit), headers: { 'Content-Type': 'application/pdf', 'X-QB-File-Name': encodeURIComponent(name) } };
}

// A file the site sends back (a PDF), as an embedded resource the client can save or read.
async function fileOutput(response, uri) {
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
  const disposition = response.headers.get('content-disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  let name = 'file.pdf';
  try { name = encoded ? decodeURIComponent(encoded) : /filename="([^"]+)"/i.exec(disposition)?.[1] ?? name; } catch {}
  return {
    content: [
      { type: 'text', text: JSON.stringify({ fileName: name, mimeType: type, bytes: bytes.length }) },
      { type: 'resource', resource: { uri, mimeType: type, blob: bytes.toString('base64') } },
    ],
  };
}

async function previewGraph(userId, source, requestSignal) {
  if (typeof source !== 'string' || source.length > 20000) throw new HttpError(400, 'source must be the graph\'s lines (20000 characters at most).');
  if (requestSignal.aborted) throw new HttpError(408, '그래프 미리보기 요청이 취소되었습니다.');
  await rateLimit(`graph-preview:${userId}`, 12, 60);
  await rateLimit('graph-preview:site', 60, 60);
  if (requestSignal.aborted) throw new HttpError(408, '그래프 미리보기 요청이 취소되었습니다.');
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(45_000)]);
  const graph = parseGraph(source);
  const svg = graphSvg(source);
  const summary = { items: graph.items.length, problems: graph.errors };
  let image = null;
  try {
    image = (await graphPng(svg, { signal })).toString('base64');
  } catch (error) {
    if (requestSignal.aborted) throw new HttpError(408, '그래프 미리보기 요청이 취소되었습니다.');
    if (signal.aborted) throw new HttpError(503, '그래프 미리보기 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.');
    if (error instanceof HttpError) throw error;
    console.error('Graph preview error', error.code ?? error.name);
  }
  return {
    content: [
      { type: 'text', text: JSON.stringify(image ? summary : { ...summary, svg }) },
      ...(image ? [{ type: 'image', data: image, mimeType: 'image/png' }] : []),
    ],
    structuredContent: summary,
  };
}

function appOrigin(request) {
  const configured = process.env.APP_ORIGIN || process.env.APP_URL;
  try {
    return new URL(configured || request.url).origin;
  } catch {
    return new URL(request.url).origin;
  }
}

async function callTool(user, params, request) {
  const action = tools.find((candidate) => candidate.schema.name === params?.name);
  if (!action) return null;
  const args = params.arguments ?? {};
  const properties = action.schema.inputSchema.properties;
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      action.required.some((field) => !Object.hasOwn(args, field)) ||
      Object.keys(args).some((field) => !Object.hasOwn(properties, field))) {
    return toolOutput('Required tool arguments are missing or unexpected arguments were provided.', true);
  }
  for (const [field, schema] of Object.entries(properties)) {
    if (schema.format === 'uuid' && Object.hasOwn(args, field) && (typeof args[field] !== 'string' || !uuidPattern.test(args[field]))) {
      return toolOutput(`${field} must be a UUID string.`, true);
    }
    if (schema.enum && Object.hasOwn(args, field) && !schema.enum.includes(args[field])) {
      return toolOutput(`${field} must be one of ${schema.enum.join(', ')}.`, true);
    }
  }

  try {
    if (action.run) {
      const result = await action.run(user, args, request);
      return result?.content ? result : toolOutput(result);
    }
    if (!action.classless) await requireClass(user, args.classId, { teacher: true });
    const segments = action.path ? action.path(args) : ['classes', args.classId, action.scope, ...(action.item ? [args.id] : []), ...action.action];
    const url = new URL(`/api/${segments.join('/')}`, request.url);
    for (const [key, value] of Object.entries(action.search?.(args) ?? {})) url.searchParams.set(key, value);
    let body;
    let headers = {};
    if (action.body) ({ body, headers } = action.body(args));
    else {
      const payload = action.payload?.(args);
      body = payload instanceof FormData ? payload : payload === undefined ? undefined : JSON.stringify(payload);
      if (typeof body === 'string') headers = { 'Content-Type': 'application/json' };
    }
    const subRequest = new Request(url, { method: action.method, headers, body });
    const response = await handlers[action.handler]({ request: subRequest, user }, segments);
    if (!response || !response.ok) {
      return toolOutput('The class content operation could not be completed.', true);
    }
    if (action.output === 'file') return await fileOutput(response, `questionbank:/${segments.join('/')}${url.search}`);
    const data = await response.json();
    return toolOutput(action.shape ? action.shape(data, request, args) : data);
  } catch (error) {
    const failure = storageQuotaError(error) ?? error;
    if (failure instanceof HttpError) return toolOutput(failure.message, true);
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
