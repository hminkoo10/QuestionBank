import { randomInt, randomUUID } from 'node:crypto';
import { cardAnswerKeys, chooseCardDistractors } from './card-similarity.js';
import { HttpError, json, query, readJson, transaction } from './db.js';

const idPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const teacherActions = new Set(['start', 'reveal', 'advance', 'end']);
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

const roomFields = `id, created_by, phase, seconds_per_question, question_index, opened_at, closes_at, ended_at,
  jsonb_array_length(questions) AS question_count, questions->question_index AS active_question,
  clock_timestamp() AS server_time`;

async function latestRoom(run, materialId, lock = '') {
  const { rows: [room] } = await run(
    `SELECT ${roomFields} FROM card_live_rooms WHERE material_id=$1 ORDER BY created_at DESC, id LIMIT 1 ${lock}`,
    [materialId],
  );
  return room;
}

async function roomById(run, materialId, roomId, lock = '') {
  const { rows: [room] } = await run(
    `SELECT ${roomFields} FROM card_live_rooms WHERE material_id=$1 AND id=$2 ${lock}`,
    [materialId, roomId],
  );
  if (!room) throw new HttpError(404, '퀴즈 방을 찾을 수 없습니다.');
  return room;
}

function phaseOf(room) {
  return room.phase === 'question' && room.server_time >= room.closes_at ? 'reveal' : room.phase;
}

async function roomState(run, room, ctx) {
  if (!room) return { room: null };
  const phase = phaseOf(room);
  const { user, canManage } = ctx;
  const disclosedIndex = room.question_index - Number(phase === 'question');
  const privateBoard = await standings(run, room.id, disclosedIndex, user.id, canManage);
  const mostRecent = room.active_question;
  const question = mostRecent && ['question', 'reveal'].includes(phase)
    ? await questionView(run, room, phase, ctx) : null;
  const { rows: [counts] } = await run(
    `SELECT
       (SELECT COUNT(*)::int FROM card_live_participants WHERE room_id=$1) AS participants,
       (SELECT COUNT(*)::int FROM card_live_answers WHERE room_id=$1 AND question_index=$2) AS answers`,
    [room.id, room.question_index],
  );
  return { room: {
    id: room.id,
    phase,
    secondsPerQuestion: room.seconds_per_question,
    questionCount: room.question_count,
    questionNumber: room.question_index + 1,
    serverTime: room.server_time,
    endsAt: phase === 'question' ? room.closes_at : null,
    participantsCount: counts.participants,
    answersCount: counts.answers,
    question,
    // Teachers may also join a room another teacher opened and play like a student.
    hostedByMe: room.created_by === user.id,
    me: privateBoard.find((entry) => entry.id === user.id) ?? null,
    participants: canManage ? privateBoard : null,
  } };
}

async function standings(run, roomId, disclosedIndex, userId, canManage) {
  const { rows } = await run(
    `WITH totals AS (
       SELECT p.user_id AS id, u.name, u.username,
         COALESCE(SUM(a.points) FILTER (WHERE a.question_index <= $2),0)::int AS score,
         COUNT(a.choice_id) FILTER (WHERE a.correct AND a.question_index <= $2)::int AS "correctAnswers",
         COUNT(a.choice_id)::int AS answered
       FROM card_live_participants p JOIN users u ON u.id=p.user_id
       LEFT JOIN card_live_answers a ON a.room_id=p.room_id AND a.user_id=p.user_id
       WHERE p.room_id=$1 GROUP BY p.user_id,u.name,u.username
     ), ranked AS (
       SELECT *, DENSE_RANK() OVER (ORDER BY score DESC)::int AS rank FROM totals
     )
     SELECT * FROM ranked WHERE $4 OR id=$3 ORDER BY rank, name, id`,
    [roomId, disclosedIndex, userId, canManage],
  );
  return rows;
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
  return {
    id,
    prompt: cards.get(cardId).front,
    promptImage: imageUrl(ctx, room.id, id, cards.get(cardId).front_image),
    choices: choices.map((choiceId) => ({
      id: choiceId,
      text: cards.get(choiceId).back,
      image: imageUrl(ctx, room.id, id, cards.get(choiceId).back_image, choiceId),
    })),
    correctChoiceId: phase === 'reveal' ? cardId : null,
    myAnswerChoiceId: answer?.choice_id ?? null,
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
  return transaction(async (client) => {
    const run = client.query.bind(client);
    const deck = await loadDeck(run, ctx, true);
    if (!deck.published) throw new HttpError(409, '게시된 카드 세트에서 퀴즈 방을 열 수 있습니다.');
    const prior = await latestRoom(run, ctx.id);
    if (prior && prior.phase !== 'ended') throw new HttpError(409, '이미 진행 중인 퀴즈 방이 있습니다.');
    const { cards, questions } = createQuestions(deck.cards, count);
    const roomId = randomUUID();
    await run(
      'INSERT INTO card_live_rooms (id,material_id,created_by,seconds_per_question,questions) VALUES ($1,$2,$3,$4,$5)',
      [roomId, ctx.id, ctx.user.id, seconds, JSON.stringify(questions)],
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

async function nextQuestion(run, room) {
  await run(
    `WITH timer AS (SELECT clock_timestamp() AS opened)
     UPDATE card_live_rooms r SET question_index=question_index+1, phase='question',
       opened_at=timer.opened, closes_at=timer.opened + make_interval(secs => seconds_per_question)
     FROM timer WHERE r.id=$1`,
    [room.id],
  );
}

async function endRoom(run, roomId) {
  await run("UPDATE card_live_rooms SET phase='ended',ended_at=clock_timestamp() WHERE id=$1", [roomId]);
}

async function manageRoom(run, room, action) {
  const phase = phaseOf(room);
  if (action === 'end') return endRoom(run, room.id);
  if (action === 'start') {
    if (phase !== 'lobby') throw new HttpError(409, '대기 중인 퀴즈만 시작할 수 있습니다.');
    return nextQuestion(run, room);
  }
  if (action === 'reveal') {
    if (!['question', 'reveal'].includes(phase)) throw new HttpError(409, '진행 중인 문항이 없습니다.');
    await run("UPDATE card_live_rooms SET phase='reveal' WHERE id=$1", [room.id]);
    return;
  }
  if (phase !== 'reveal') throw new HttpError(409, '현재 문항의 정답을 먼저 공개해 주세요.');
  if (room.question_index + 1 >= room.question_count) return endRoom(run, room.id);
  return nextQuestion(run, room);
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

export async function cardLiveRoutes(ctx, action) {
  const method = ctx.request.method;
  if (method === 'GET' && (!action || action === 'image')) {
    await loadDeck(query, ctx);
    if (action === 'image') return embeddedImage(ctx);
    return json(await roomState(query, await latestRoom(query, ctx.id), ctx));
  }
  if (method !== 'POST') throw new HttpError(405, '지원하지 않는 요청 방식입니다.');

  const managing = !action || teacherActions.has(action);
  if (managing && !ctx.canManage) throw new HttpError(403, '클래스 선생님만 퀴즈를 운영할 수 있습니다.');
  if (!managing && !studentActions.has(action)) throw new HttpError(404, '퀴즈 기능을 찾을 수 없습니다.');

  const input = requireBody(await readJson(ctx.request, { maxBytes: 8192 }));
  if (!action) return createRoom(ctx, input);
  const roomId = uuid(input.roomId);
  return transaction(async (client) => {
    const run = client.query.bind(client);
    await loadDeck(run, ctx);
    const room = await roomById(run, ctx.id, roomId, action === 'answer' ? 'FOR SHARE' : 'FOR UPDATE');
    if (room.phase === 'ended') throw new HttpError(409, '퀴즈가 이미 종료되었습니다.');
    if (managing) await manageRoom(run, room, action);
    if (action === 'join') await joinRoom(run, room, ctx.user);
    if (action === 'answer') await submitChoice(run, room, input, ctx.user);
    return json(await roomState(run, await roomById(run, ctx.id, roomId), ctx));
  });
}
