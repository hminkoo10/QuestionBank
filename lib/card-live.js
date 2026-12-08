import { randomInt, randomUUID } from 'node:crypto';
import { cardAnswerKeys, chooseCardDistractors } from './card-similarity.js';
import { HttpError, json, query, readJson, transaction } from './db.js';
import { documentPdf } from './exam-pdf.js';
import { pdfDownload } from './exam-documents.js';
import { wordListHtml } from './live-wordlist.js';

const idPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const teacherActions = new Set(['start', 'reveal', 'advance', 'end', 'auto']);
const studentActions = new Set(['join', 'answer']);

function uuid(value) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new HttpError(400, '퀴즈 식별자가 올바르지 않습니다.');
  return value.toLowerCase();
}

function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${label}은 ${min}~${max} 사이의 정수여야 합니다.`);
  }
  return value;
}

function shuffle(values) {
  const shuffled = values.slice();
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const pick = randomInt(index + 1);
    [shuffled[index], shuffled[pick]] = [shuffled[pick], shuffled[index]];
  }
  return shuffled;
}

const promptKey = (text) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const deckPath = (ctx) => [ctx.id, ctx.classId, ctx.canManage];

async function loadDeck(run, ctx, includeCards = false) {
  const { rows: [deck] } = await run(
    `SELECT published ${includeCards ? ', cards' : ''} FROM class_materials
     WHERE id=$1 AND class_id=$2 AND type='cards' AND ($3 OR published)
     ${includeCards ? 'FOR UPDATE' : ''}`,
    deckPath(ctx),
  );
  if (!deck) throw new HttpError(404, '암기카드를 찾을 수 없습니다.');
  return deck;
}

function createQuestions(source, requested) {
  const values = shuffle(source).map((card) => ({
    ...card, id: randomUUID(), promptKey: promptKey(card.front), answerKeys: cardAnswerKeys(card.back),
  }));
  const prompts = new Map();
  const distinctAnswers = new Set();
  for (const card of values) {
    if (!prompts.has(card.promptKey)) prompts.set(card.promptKey, { cards: new Map(), validAnswers: [], keys: new Set() });
    const prompt = prompts.get(card.promptKey);
    const mainAnswer = card.answerKeys[0];
    prompt.cards.set(mainAnswer, card);
    prompt.validAnswers.push(card.back);
    for (const key of card.answerKeys) prompt.keys.add(key);
    distinctAnswers.add(mainAnswer);
  }
  if (prompts.size < 2 || distinctAnswers.size < 2) {
    throw new HttpError(400, '앞면과 정답이 서로 다른 카드가 두 장 이상 필요합니다.');
  }

  // Match a prompt to a distinct correct answer only if at least one incorrect choice is available.
  // Different cards with the same prompt can all supply valid answers, including listed aliases.
  const pairs = new Map();
  function matchPrompt(prompt, visited) {
    for (const [answer, card] of prompts.get(prompt).cards) {
      if (visited.has(answer)) continue;
      visited.add(answer);
      const previous = pairs.get(answer);
      if (!previous || matchPrompt(previous.promptKey, visited)) {
        pairs.set(answer, card);
        return true;
      }
    }
    return false;
  }
  for (const [prompt, { keys }] of prompts) {
    if (values.some((entry) => entry.promptKey !== prompt && entry.answerKeys.length && entry.answerKeys.every((key) => !keys.has(key)))) {
      matchPrompt(prompt, new Set());
    }
  }
  if (!pairs.size) throw new HttpError(400, '서로 다른 오답 보기를 만들 수 있는 카드가 필요합니다.');

  const questions = shuffle([...pairs.values()]).slice(0, requested).map((card) => {
    const candidates = values.filter((entry) => entry.promptKey !== card.promptKey);
    const distractors = chooseCardDistractors(card, candidates, {
      answerSide: 'back', validAnswers: prompts.get(card.promptKey).validAnswers, limit: 3,
    });
    return { id: randomUUID(), cardId: card.id, choices: shuffle([card.id, ...distractors.map((entry) => entry.id)]) };
  });
  const used = new Set(questions.flatMap((question) => question.choices));
  const cards = values.filter((card) => used.has(card.id)).map(({id, front, back, frontImage, backImage}) => ({
    id, front, back, frontImage, backImage,
  }));
  return { questions, cards };
}

// A question shows its answer once its time is up or everyone in the room has answered it
// (reveal_from); the teacher may also reveal it sooner. Both are worked out on every read, so
// no one has to be watching for the moment to come.
const roomFields = `r.id, r.created_by, r.phase, r.seconds_per_question, r.question_index, r.opened_at, r.closes_at,
  r.ended_at, r.auto_advance, r.reveal_seconds, r.revealed_at,
  jsonb_array_length(r.questions) AS question_count, r.questions->r.question_index AS active_question,
  people.count AS participants_count, answers.count AS answers_count,
  CASE WHEN r.phase = 'reveal' THEN COALESCE(r.revealed_at, r.closes_at)
       WHEN r.phase = 'question' AND people.count > 0 AND answers.count >= people.count THEN LEAST(r.closes_at, answers.last)
       WHEN r.phase = 'question' THEN r.closes_at END AS reveal_from,
  clock_timestamp() AS server_time`;
const roomSource = `card_live_rooms r
  CROSS JOIN LATERAL (SELECT COUNT(*)::int AS count FROM card_live_participants WHERE room_id = r.id) people
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS count, MAX(answered_at) AS last
    FROM card_live_answers WHERE room_id = r.id AND question_index = r.question_index
  ) answers`;

async function latestRoom(run, materialId, lock = '') {
  const { rows: [room] } = await run(
    `SELECT ${roomFields} FROM ${roomSource} WHERE r.material_id=$1 ORDER BY r.created_at DESC, r.id LIMIT 1 ${lock}`,
    [materialId],
  );
  return room;
}

async function findRoom(run, materialId, roomId, lock = '') {
  const { rows: [room] } = await run(
    `SELECT ${roomFields} FROM ${roomSource} WHERE r.material_id=$1 AND r.id=$2 ${lock}`,
    [materialId, roomId],
  );
  return room;
}

async function roomById(run, materialId, roomId, lock = '') {
  const room = await findRoom(run, materialId, roomId, lock);
  if (!room) throw new HttpError(404, '퀴즈 방을 찾을 수 없습니다.');
  return room;
}

function phaseOf(room) {
  return room.phase === 'question' && room.server_time >= room.reveal_from ? 'reveal' : room.phase;
}

// 자동 진행: when the answer has shown for reveal_seconds, the next question opens.
function nextAt(room) {
  return room.auto_advance && phaseOf(room) === 'reveal'
    ? new Date(room.reveal_from.getTime() + room.reveal_seconds * 1000) : null;
}

// Every read may move a room on whose next question is due. The update names the question it
// moves on from, so when many pollers come at once only one of them does.
async function settle(room) {
  const due = room && nextAt(room);
  if (!due || room.server_time < due) return false;
  return advance(query, room, { auto: true });
}

async function roomState(run, room, ctx) {
  if (!room) return { room: null };
  const phase = phaseOf(room);
  const { user, canManage } = ctx;
  const disclosedIndex = room.question_index - Number(phase === 'question');
  const board = await standings(run, room.id, disclosedIndex);
  const mostRecent = room.active_question;
  const question = mostRecent && ['question', 'reveal'].includes(phase)
    ? await questionView(run, room, phase, ctx) : null;
  const me = board.find((entry) => entry.id === user.id) ?? null;
  return { room: {
    id: room.id,
    phase,
    secondsPerQuestion: room.seconds_per_question,
    autoAdvance: room.auto_advance,
    revealSeconds: room.reveal_seconds,
    questionCount: room.question_count,
    questionNumber: room.question_index + 1,
    serverTime: room.server_time,
    endsAt: phase === 'question' ? room.closes_at : null,
    nextAt: nextAt(room),
    participantsCount: room.participants_count,
    answersCount: room.answers_count,
    question,
    // Teachers may also join a room another teacher opened and play like a student.
    hostedByMe: room.created_by === user.id,
    me,
    // Everyone sees the ranking; only the class's teachers see login names and who has answered.
    participants: board.map((entry) => canManage ? entry : publicEntry(entry)),
    review: phase === 'ended' ? await reviewOf(run, room, user.id) : null,
  } };
}

function publicEntry({ id, name, score, gained, rank, previousRank, correctAnswers, lastCorrect }) {
  return { id, name, score, gained, rank, previousRank, correctAnswers, lastCorrect };
}

// Scores count up to the last question whose answer has shown. `gained` is what that question
// added and `previousRank` the place before it, for the board's +점 and moving rows.
async function standings(run, roomId, disclosedIndex) {
  const { rows } = await run(
    `WITH totals AS (
       SELECT p.user_id AS id, u.name, u.username,
         COALESCE(SUM(a.points) FILTER (WHERE a.question_index <= $2),0)::int AS score,
         COALESCE(SUM(a.points) FILTER (WHERE a.question_index = $2),0)::int AS gained,
         COUNT(a.choice_id) FILTER (WHERE a.correct AND a.question_index <= $2)::int AS "correctAnswers",
         COALESCE(bool_or(a.correct) FILTER (WHERE a.question_index = $2), false) AS "lastCorrect",
         COUNT(a.choice_id)::int AS answered
       FROM card_live_participants p JOIN users u ON u.id=p.user_id
       LEFT JOIN card_live_answers a ON a.room_id=p.room_id AND a.user_id=p.user_id
       WHERE p.room_id=$1 GROUP BY p.user_id,u.name,u.username
     )
     SELECT *, DENSE_RANK() OVER (ORDER BY score DESC)::int AS rank,
       DENSE_RANK() OVER (ORDER BY score - gained DESC)::int AS "previousRank"
     FROM totals ORDER BY rank, name, id`,
    [roomId, disclosedIndex],
  );
  return rows;
}

// The finished room, question by question: what was asked, how many got it, and the viewer's answer.
async function reviewOf(run, room, userId, { images = false } = {}) {
  const { rows } = await run(
    `WITH asked AS (
       SELECT (q.position - 1)::int AS index, (q.value->>'cardId')::uuid AS card_id
       FROM card_live_rooms r, jsonb_array_elements(r.questions) WITH ORDINALITY AS q(value, position)
       WHERE r.id = $1 AND q.position - 1 <= r.question_index
     )
     SELECT asked.index, card.front AS prompt, card.back AS answer,
       ${images ? 'card.front_image AS prompt_image,' : "COALESCE(card.front_image, '') <> '' AS has_image,"}
       COUNT(a.user_id)::int AS answered, COUNT(a.user_id) FILTER (WHERE a.correct)::int AS correct,
       mine.correct AS my_correct, chosen.back AS my_choice
     FROM asked
     JOIN card_live_cards card ON card.room_id = $1 AND card.id = asked.card_id
     LEFT JOIN card_live_answers a ON a.room_id = $1 AND a.question_index = asked.index
     LEFT JOIN card_live_answers mine ON mine.room_id = $1 AND mine.question_index = asked.index AND mine.user_id = $2
     LEFT JOIN card_live_cards chosen ON chosen.room_id = $1 AND chosen.id = mine.choice_id
     GROUP BY asked.index, card.id, card.front, card.back, card.front_image, mine.correct, chosen.back
     ORDER BY asked.index`,
    [room.id, userId],
  );
  return rows.map((row) => ({
    number: row.index + 1,
    prompt: row.prompt,
    answer: row.answer,
    ...(images ? { promptImage: row.prompt_image } : { hasImage: row.has_image }),
    answered: row.answered,
    correct: row.correct,
    myChoice: row.my_choice ?? null,
    myCorrect: row.my_correct ?? null,
  }));
}

function imageUrl(ctx, roomId, questionId, image, choiceId) {
  if (image !== 'embedded') return image || null;
  const params = new URLSearchParams({ roomId, questionId });
  if (choiceId) params.set('choiceId', choiceId);
  return `/api/classes/${ctx.classId}/materials/${ctx.id}/live/image?${params}`;
}

async function questionView(run, room, phase, ctx) {
  const { id, cardId, choices } = room.active_question;
  const { rows } = await run(
    `SELECT id, front, back,
       CASE WHEN lower(left(front_image, 5)) = 'data:' THEN 'embedded' ELSE front_image END AS front_image,
       CASE WHEN lower(left(back_image, 5)) = 'data:' THEN 'embedded' ELSE back_image END AS back_image
     FROM card_live_cards WHERE room_id=$1 AND id=ANY($2::uuid[])`,
    [room.id, choices],
  );
  const cards = new Map(rows.map((card) => [card.id, card]));
  const { rows: [answer] } = await run(
    'SELECT choice_id FROM card_live_answers WHERE room_id=$1 AND question_index=$2 AND user_id=$3',
    [room.id, room.question_index, ctx.user.id],
  );
  // 정답률 and how the answers spread over the choices, once the answer shows.
  const revealed = phase === 'reveal';
  const picks = new Map();
  if (revealed) {
    const { rows: counts } = await run(
      'SELECT choice_id, COUNT(*)::int AS count FROM card_live_answers WHERE room_id=$1 AND question_index=$2 GROUP BY choice_id',
      [room.id, room.question_index],
    );
    for (const row of counts) picks.set(row.choice_id, row.count);
  }
  return {
    id,
    prompt: cards.get(cardId).front,
    promptImage: imageUrl(ctx, room.id, id, cards.get(cardId).front_image),
    choices: choices.map((choiceId) => ({
      id: choiceId,
      text: cards.get(choiceId).back,
      image: imageUrl(ctx, room.id, id, cards.get(choiceId).back_image, choiceId),
      picks: revealed ? picks.get(choiceId) ?? 0 : null,
    })),
    correctChoiceId: revealed ? cardId : null,
    myAnswerChoiceId: answer?.choice_id ?? null,
    stats: revealed ? {
      participants: room.participants_count,
      answered: room.answers_count,
      correct: picks.get(cardId) ?? 0,
    } : null,
  };
}

async function embeddedImage(ctx) {
  const { searchParams } = new URL(ctx.request.url);
  const roomId = uuid(searchParams.get('roomId'));
  const questionId = uuid(searchParams.get('questionId'));
  const choiceId = searchParams.has('choiceId') ? uuid(searchParams.get('choiceId')) : null;
  const room = await roomById(query, ctx.id, roomId);
  const question = room.active_question;
  const missing = () => new HttpError(404, '퀴즈 이미지를 찾을 수 없습니다.');
  if (!['question', 'reveal'].includes(phaseOf(room)) || question?.id !== questionId ||
      (choiceId && !question.choices.includes(choiceId))) throw missing();
  const { rows: [row] } = await query(
    `SELECT ${choiceId ? 'back_image' : 'front_image'} AS image FROM card_live_cards WHERE room_id=$1 AND id=$2`,
    [roomId, choiceId ?? question.cardId],
  );
  const [, mime, base64] = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/]+=*)$/i.exec(row?.image ?? '') ?? [];
  if (!mime) throw missing();
  return new Response(Buffer.from(base64, 'base64'), {
    headers: { 'Content-Type': mime.toLowerCase(), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' },
  });
}

async function createRoom(ctx, input) {
  const seconds = integer(input.secondsPerQuestion, 5, 120, '문항 제한 시간');
  const count = integer(input.questionCount ?? 10, 1, 50, '문항 수');
  const autoAdvance = input.autoAdvance ?? true;
  if (typeof autoAdvance !== 'boolean') throw new HttpError(400, '자동 진행 설정을 확인해 주세요.');
  const revealSeconds = integer(input.revealSeconds ?? 5, 3, 30, '정답 보여 주는 시간');
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const deck = await loadDeck(run, ctx, true);
    if (!deck.published) throw new HttpError(409, '게시된 카드 세트에서 퀴즈 방을 열 수 있습니다.');
    const prior = await latestRoom(run, ctx.id);
    if (prior && prior.phase !== 'ended') throw new HttpError(409, '이미 진행 중인 퀴즈 방이 있습니다.');
    const { cards, questions } = createQuestions(deck.cards, count);
    const roomId = randomUUID();
    await run(
      `INSERT INTO card_live_rooms (id,material_id,created_by,seconds_per_question,questions,auto_advance,reveal_seconds)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [roomId, ctx.id, ctx.user.id, seconds, JSON.stringify(questions), autoAdvance, revealSeconds],
    );
    await run(
      `INSERT INTO card_live_cards (room_id, id, front, back, front_image, back_image)
       SELECT $1, card.id, card.front, card.back, card."frontImage", card."backImage"
       FROM jsonb_to_recordset($2) AS card(id uuid, front text, back text, "frontImage" text, "backImage" text)`,
      [roomId, JSON.stringify(cards)],
    );
    return json(await roomState(run, await roomById(run, ctx.id, roomId), ctx), 201);
  });
}

// Opens the question after the one `room` was read on, or ends the room after the last. Both
// name the question they move on from, so a press or poll that comes late changes nothing.
async function advance(run, room, { auto = false } = {}) {
  const last = room.question_index + 1 >= room.question_count;
  const { rowCount } = await run(
    `WITH timer AS (SELECT clock_timestamp() AS now)
     UPDATE card_live_rooms r SET ${last
       ? "phase='ended', ended_at=timer.now"
       : `question_index=question_index+1, phase='question', revealed_at=NULL,
          opened_at=timer.now, closes_at=timer.now + make_interval(secs => seconds_per_question)`}
     FROM timer WHERE r.id=$1 AND r.question_index=$2 AND r.phase <> 'ended'${auto ? ' AND r.auto_advance' : ''}`,
    [room.id, room.question_index],
  );
  return rowCount > 0;
}

async function endRoom(run, roomId) {
  await run("UPDATE card_live_rooms SET phase='ended',ended_at=clock_timestamp() WHERE id=$1", [roomId]);
}

async function manageRoom(run, room, action, input) {
  const phase = phaseOf(room);
  if (action === 'end') return endRoom(run, room.id);
  if (action === 'auto') {
    if (typeof input.on !== 'boolean') throw new HttpError(400, '자동 진행 설정을 확인해 주세요.');
    // Turned on while an answer shows: the countdown to the next question starts now.
    const restart = input.on && phase === 'reveal';
    await run(
      `UPDATE card_live_rooms SET auto_advance=$2${restart ? ", phase='reveal', revealed_at=clock_timestamp()" : ''} WHERE id=$1`,
      [room.id, input.on],
    );
    return;
  }
  if (action === 'start') {
    if (phase !== 'lobby') throw new HttpError(409, '대기 중인 퀴즈만 시작할 수 있습니다.');
    return advance(run, room);
  }
  // A press made on a question the room has already left (자동 진행 opened the next a moment
  // before) does nothing, so it never skips a question.
  if (input.questionIndex !== undefined && input.questionIndex !== room.question_index) return;
  if (action === 'reveal') {
    if (!['question', 'reveal'].includes(phase)) throw new HttpError(409, '진행 중인 문항이 없습니다.');
    if (room.phase === 'reveal') return;
    await run(
      "UPDATE card_live_rooms SET phase='reveal', revealed_at=LEAST(clock_timestamp(), $2::timestamptz) WHERE id=$1",
      [room.id, room.reveal_from],
    );
    return;
  }
  if (phase !== 'reveal') throw new HttpError(409, '현재 문항의 정답을 먼저 공개해 주세요.');
  return advance(run, room);
}

async function joinRoom(run, room, user) {
  if (room.created_by === user.id) throw new HttpError(409, '퀴즈를 연 선생님은 참가하지 않고 진행을 맡습니다.');
  if (phaseOf(room) !== 'lobby') {
    const { rowCount } = await run('SELECT 1 FROM card_live_participants WHERE room_id=$1 AND user_id=$2', [room.id, user.id]);
    if (!rowCount) throw new HttpError(409, '퀴즈가 이미 시작되었습니다.');
    return;
  }
  await run(
    'INSERT INTO card_live_participants (room_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [room.id, user.id],
  );
}

async function submitChoice(run, room, input, user) {
  const questionId = uuid(input.questionId);
  const choiceId = uuid(input.choiceId);
  const current = room.active_question;
  if (phaseOf(room) !== 'question' || questionId !== current?.id) throw new HttpError(409, '이 문항의 답안 제출이 종료되었습니다.');
  if (!current.choices.includes(choiceId)) throw new HttpError(400, '주어진 보기에서 답안을 선택해 주세요.');
  const { rowCount: joined } = await run('SELECT 1 FROM card_live_participants WHERE room_id=$1 AND user_id=$2',
    [room.id, user.id]);
  if (!joined) throw new HttpError(403, '퀴즈 방에 가입해 주세요.');

  const result = await run(
    `WITH timer AS (SELECT clock_timestamp() AS submitted)
     INSERT INTO card_live_answers (room_id,question_index,user_id,choice_id,correct,points,answered_at)
     SELECT $1,$2,$3,$4,$5,
       CASE WHEN $5 THEN 100 + LEAST(100, floor(100 * extract(epoch FROM ($6::timestamptz-timer.submitted)) / $7)::int)
            ELSE 0 END,
       timer.submitted
     FROM timer WHERE timer.submitted < $6::timestamptz
     ON CONFLICT (room_id,question_index,user_id) DO NOTHING`,
    [room.id, room.question_index, user.id, choiceId, choiceId === current.cardId, room.closes_at, room.seconds_per_question],
  );
  if (!result.rowCount) {
    const { rows: [prior] } = await run(
      'SELECT choice_id FROM card_live_answers WHERE room_id=$1 AND question_index=$2 AND user_id=$3',
      [room.id, room.question_index, user.id],
    );
    if (prior?.choice_id !== choiceId) {
      throw new HttpError(409, prior ? '이 문항에 이미 답했습니다.' : '이 문항의 답안 제출이 종료되었습니다.');
    }
  }
}

function requireBody(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, '요청을 확인해 주세요.');
  return value;
}

// 틀린 단어장: a learner's missed words from a finished room as a printable PDF. A teacher who ran
// the room gets the words the class missed, hardest first, with each one's 정답률.
async function wordList(ctx) {
  const { searchParams } = new URL(ctx.request.url);
  const room = await roomById(query, ctx.id, uuid(searchParams.get('roomId')));
  if (room.phase !== 'ended') throw new HttpError(409, '퀴즈가 끝난 뒤에 단어장을 만들 수 있어요.');
  const { rowCount: joined } = await query('SELECT 1 FROM card_live_participants WHERE room_id=$1 AND user_id=$2',
    [room.id, ctx.user.id]);
  if (!joined && !ctx.canManage) throw new HttpError(403, '퀴즈에 참가한 사람만 단어장을 받을 수 있어요.');
  const review = await reviewOf(query, room, ctx.user.id, { images: true });
  const people = room.participants_count;
  const words = joined
    ? review.filter((item) => !item.myCorrect)
    : review.filter((item) => item.correct < people).sort((a, b) => a.correct - b.correct || a.number - b.number);
  if (!words.length) throw new HttpError(404, joined ? '틀린 단어가 없어요. 모두 맞혔어요!' : '학생들이 틀린 단어가 없어요.');
  const { rows: [deck] } = await query('SELECT title FROM class_materials WHERE id=$1', [ctx.id]);
  const html = wordListHtml({
    title: deck.title, words, classWide: !joined, participants: people, asked: review.length, date: room.ended_at ?? new Date(),
  });
  return pdfDownload(await documentPdf(html), `${deck.title} ${joined ? '틀린 단어장' : '많이 틀린 단어'}.pdf`);
}

// 내 클래스 shows the live quizzes a person can go into now: an open lobby in one of their classes,
// or a game they are in or run. Rooms left open for hours are not shown.
export async function openLiveRooms(user) {
  const { rows } = await query(
    `SELECT r.id, r.phase, r.created_by = $1 AS hosted_by_me, m.id AS material_id, m.title AS material_title,
       c.id AS class_id, c.name AS class_name, host.name AS host_name,
       (SELECT COUNT(*)::int FROM card_live_participants p WHERE p.room_id = r.id) AS participants,
       EXISTS (SELECT 1 FROM card_live_participants p WHERE p.room_id = r.id AND p.user_id = $1) AS joined
     FROM card_live_rooms r
     JOIN class_materials m ON m.id = r.material_id AND m.type = 'cards' AND m.published
     JOIN class_members member ON member.class_id = m.class_id AND member.user_id = $1
     JOIN classes c ON c.id = m.class_id
     LEFT JOIN users host ON host.id = r.created_by
     WHERE r.phase <> 'ended' AND r.created_at > now() - interval '3 hours'
     ORDER BY r.created_at DESC
     LIMIT 20`,
    [user.id],
  );
  return rows
    .filter((row) => row.phase === 'lobby' || row.joined || row.hosted_by_me)
    .slice(0, 5)
    .map((row) => ({
      id: row.id,
      phase: row.phase,
      classId: row.class_id,
      className: row.class_name,
      materialId: row.material_id,
      materialTitle: row.material_title,
      hostName: row.host_name,
      participants: row.participants,
      joined: row.joined,
      hostedByMe: row.hosted_by_me,
    }));
}

export async function cardLiveRoutes(ctx, action) {
  const method = ctx.request.method;
  if (method === 'GET' && (!action || action === 'image' || action === 'wordlist')) {
    await loadDeck(query, ctx);
    if (action === 'image') return embeddedImage(ctx);
    if (action === 'wordlist') return wordList(ctx);
    let room = await latestRoom(query, ctx.id);
    if (await settle(room)) room = await latestRoom(query, ctx.id);
    return json(await roomState(query, room, ctx));
  }
  if (method !== 'POST') throw new HttpError(405, '지원하지 않는 요청 방식입니다.');

  const managing = !action || teacherActions.has(action);
  if (managing && !ctx.canManage) throw new HttpError(403, '클래스 선생님만 퀴즈를 운영할 수 있습니다.');
  if (!managing && !studentActions.has(action)) throw new HttpError(404, '퀴즈 기능을 찾을 수 없습니다.');

  const input = requireBody(await readJson(ctx.request, { maxBytes: 8192 }));
  if (!action) return createRoom(ctx, input);
  const roomId = uuid(input.roomId);
  if (input.questionIndex !== undefined && !Number.isInteger(input.questionIndex)) {
    throw new HttpError(400, '문항 번호가 올바르지 않습니다.');
  }
  await settle(await findRoom(query, ctx.id, roomId));
  return transaction(async (client) => {
    const run = client.query.bind(client);
    await loadDeck(run, ctx);
    const room = await roomById(run, ctx.id, roomId, action === 'answer' ? 'FOR SHARE OF r' : 'FOR UPDATE OF r');
    if (room.phase === 'ended') throw new HttpError(409, '퀴즈가 이미 종료되었습니다.');
    if (managing) await manageRoom(run, room, action, input);
    if (action === 'join') await joinRoom(run, room, ctx.user);
    if (action === 'answer') await submitChoice(run, room, input, ctx.user);
    return json(await roomState(run, await roomById(run, ctx.id, roomId), ctx));
  });
}
