import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;

test('live cards use server timing, hold scores through reveal, and accept one response per learner', { skip: !database }, async (t) => {
  const schema = `card_live_test_${randomUUID().replaceAll('-', '')}`;
  const control = new pg.Pool({ connectionString: database });
  await control.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(database);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const previousDatabase = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url.href;
  const { getPool, HttpError, query } = await import('../lib/db.js');
  const { routes } = await import('../lib/materials.js');

  async function actor(name, role) {
    const { rows: [user] } = await query(
      "INSERT INTO users (username, name, role, password_hash, status) VALUES ($1,$1,$2,'unused','active') RETURNING id,role",
      [name, role],
    );
    return user;
  }

  async function call(user, path, method = 'GET', input, status = 200, binary = false) {
    const request = new Request(`https://qbank.test/api/${path}`, {
      method, body: input && JSON.stringify(input),
    });
    const response = await routes({ request, user }, path.split('?')[0].split('/'));
    assert.equal(response.status, status);
    return binary ? response : response.json();
  }

  function fails(work, status) {
    return assert.rejects(work, (error) => error instanceof HttpError && error.status === status);
  }

  try {
    for (const file of ['001-accounts.sql', '003-materials.sql', '006-card-study.sql', '007-card-live.sql', '021-material-news.sql']) {
      await query(await readFile(new URL(`../db/${file}`, import.meta.url), 'utf8'));
    }
    const teacher = await actor('정교사', 'teacher');
    const student = await actor('김학생', 'student');
    const second = await actor('박학생', 'student');
    const outsider = await actor('외부인', 'student');
    const { rows: [{ id: classId }] } = await query("INSERT INTO classes (name) VALUES ('교실') RETURNING id");
    const coTeacher = await actor('최교사', 'teacher');
    await query("INSERT INTO class_members (class_id,user_id,role) VALUES ($1,$2,'owner'),($1,$3,'student'),($1,$4,'student'),($1,$5,'teacher')",
      [classId, teacher.id, student.id, second.id, coTeacher.id]);

    const materialPath = `classes/${classId}/materials`;
    const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJEsAAAAASUVORK5CYII=';
    const cards = [
      { front: 'seoul', back: '서울' },
      { front: 'busan', back: '부산' },
      { front: 'daejeon', back: '대전' },
    ].map((card) => ({ ...card, frontImage: pixel, backImage: pixel }));
    const { material } = await call(teacher, materialPath, 'POST', { type: 'cards', title: '도시', cards }, 201);
    const live = `${materialPath}/${material.id}/live`;
    await fails(() => call(teacher, live, 'POST', { secondsPerQuestion: 5 }), 409);
    await call(teacher, `${materialPath}/${material.id}/publish`, 'POST', { published: true });
    assert.equal((await call(student, live)).room, null);
    await fails(() => call(outsider, live), 404);
    await fails(() => call(student, live, 'POST', { secondsPerQuestion: 5 }), 403);
    const { room: lobby } = await call(teacher, live, 'POST', { secondsPerQuestion: 5, questionCount: 2 }, 201);
    const roomId = lobby.id;
    assert.equal(lobby.phase, 'lobby');
    assert.equal(lobby.question, null);
    assert.equal(lobby.questionCount, 2);
    await fails(() => call(teacher, live, 'POST', { secondsPerQuestion: 5 }), 409);
    assert.ok((await call(student, `${live}/join`, 'POST', { roomId })).room.me);
    // A teacher who did not open the room may play like a student; the host runs it instead.
    assert.equal(lobby.hostedByMe, true);
    await fails(() => call(teacher, `${live}/join`, 'POST', { roomId }), 409);
    const { room: coTeacherView } = await call(coTeacher, `${live}/join`, 'POST', { roomId });
    assert.equal(coTeacherView.hostedByMe, false);
    assert.equal(coTeacherView.me.name, '최교사');
    const { room: started } = await call(teacher, `${live}/start`, 'POST', { roomId });
    assert.equal(started.phase, 'question');
    assert.equal(started.questionNumber, 1);
    assert.equal(started.question.correctChoiceId, null);
    assert.ok(Date.parse(started.endsAt) > Date.parse(started.serverTime));
    assert.equal(started.question.promptImage.includes('choiceId='), false);
    const assetPath = started.question.promptImage.slice('/api/'.length);
    const asset = await call(student, assetPath, 'GET', undefined, 200, true);
    assert.equal(asset.headers.get('Content-Type'), 'image/png');
    assert.deepEqual(Buffer.from(await asset.arrayBuffer()), Buffer.from(pixel.split(',')[1], 'base64'));
    await fails(() => call(outsider, assetPath, 'GET', undefined, 200, true), 404);
    await fails(() => call(second, `${live}/join`, 'POST', { roomId }), 409);
    await fails(() => call(student, `${live}/reveal`, 'POST', { roomId }), 403);
    const correctText = cards.find((card) => card.front === started.question.prompt).back;
    const choice = started.question.choices.find((option) => option.text === correctText);
    const wrong = started.question.choices.find((option) => option.id !== choice.id);
    const answer = { roomId, questionId: started.question.id, choiceId: choice.id };
    await fails(() => call(second, `${live}/answer`, 'POST', answer), 403);
    const { room: answered } = await call(student, `${live}/answer`, 'POST', answer);
    assert.equal(answered.me.score, 0);
    assert.equal(answered.participants, null);
    assert.equal(answered.question.myAnswerChoiceId, choice.id);
    assert.equal(answered.question.correctChoiceId, null);
    await call(student, `${live}/answer`, 'POST', answer);
    await fails(() => call(student, `${live}/answer`, 'POST', { ...answer, choiceId: wrong.id }), 409);
    assert.equal((await call(teacher, live)).room.answersCount, 1);
    assert.equal((await call(teacher, live)).room.participants[0].score, 0);
    await fails(() => call(teacher, `${live}/advance`, 'POST', { roomId }), 409);
    await call(teacher, `${live}/reveal`, 'POST', { roomId });
    const { room: revealed } = await call(student, live);
    assert.equal(revealed.question.correctChoiceId, choice.id);
    assert.ok(revealed.me.score >= 100 && revealed.me.score <= 200);
    assert.equal(revealed.me.correctAnswers, 1);

    const { room: next } = await call(teacher, `${live}/advance`, 'POST', { roomId });
    assert.equal(next.phase, 'question');
    assert.equal(next.questionNumber, 2);
    assert.notEqual(next.question.id, started.question.id);
    await query("UPDATE card_live_rooms SET closes_at = now() - interval '1 second' WHERE id=$1", [roomId]);
    const { room: expired } = await call(student, live);
    assert.equal(expired.phase, 'reveal');
    assert.ok(expired.question.correctChoiceId);
    await fails(() => call(student, `${live}/answer`, 'POST',
      { roomId, questionId: next.question.id, choiceId: next.question.choices[0].id }), 409);
    const { room: ended } = await call(teacher, `${live}/advance`, 'POST', { roomId });
    assert.equal(ended.phase, 'ended');
    assert.equal(ended.question, null);
    assert.equal(ended.participants[0].name, '김학생');
    assert.equal(ended.participants[0].answered, 1);
    const { room: replay } = await call(teacher, live, 'POST', { secondsPerQuestion: 15 }, 201);
    assert.notEqual(replay.id, roomId);
    await fails(() => call(student, `${live}/join`, 'POST', { roomId }), 409);

    const { material: synonyms } = await call(teacher, materialPath, 'POST', {
      type: 'cards', title: '동의어',
      cards: [{ front: 'A', back: '첫째' }, { front: 'A', back: '둘째' }, { front: 'B', back: '첫째' }],
    }, 201);
    const synonymPath = `${materialPath}/${synonyms.id}`;
    await call(teacher, `${synonymPath}/publish`, 'POST', { published: true });
    const { room: synonymLobby } = await call(teacher, `${synonymPath}/live`, 'POST', { secondsPerQuestion: 10 }, 201);
    assert.equal(synonymLobby.questionCount, 1);
    const { room: synonymQuestion } = await call(teacher, `${synonymPath}/live/start`, 'POST', { roomId: synonymLobby.id });
    assert.equal(synonymQuestion.question.prompt, 'B');
    assert.deepEqual(new Set(synonymQuestion.question.choices.map((option) => option.text)), new Set(['첫째', '둘째']));

    async function roomQuestions(title, cards) {
      const { material: deck } = await call(teacher, materialPath, 'POST', { type: 'cards', title, cards }, 201);
      const path = `${materialPath}/${deck.id}`;
      await call(teacher, `${path}/publish`, 'POST', { published: true });
      const { room: newRoom } = await call(teacher, `${path}/live`, 'POST', { secondsPerQuestion: 10, questionCount: 20 }, 201);
      const { rows: [{ questions }] } = await query('SELECT questions FROM card_live_rooms WHERE id=$1', [newRoom.id]);
      const { rows: snapshot } = await query('SELECT id, front, back FROM card_live_cards WHERE room_id=$1', [newRoom.id]);
      const byId = new Map(snapshot.map((card) => [card.id, card]));
      return new Map(questions.map(({ cardId, choices }) => [
        byId.get(cardId).front, choices.map((choice) => byId.get(choice).back),
      ]));
    }

    await t.test('new rooms prefer similar cards while keeping the original choice text', async () => {
      const choices = await roomQuestions('비슷한 오답', [
        { front: 'Rain weather forecast', back: 'rainwater' },
        { front: 'Rain weather report', back: 'rainfall' },
        { front: 'Rain weather warning', back: 'rainstorm' },
        { front: 'Rain weather equipment', back: 'raincoat' },
        { front: 'Space exploration', back: ' moon ' },
        { front: 'Mathematical equation', back: 'variable' },
        { front: 'Home decor', back: 'sofa' },
        { front: 'Map coordinates', back: 'latitude' },
        { front: 'Type of sport', back: 'cycling' },
      ]);
      assert.equal(choices.size, 9);
      assert.deepEqual(new Set(choices.get('Rain weather forecast')), new Set(['rainwater', 'rainfall', 'rainstorm', 'raincoat']));
    });

    await t.test('aliases cannot be incorrect choices and prompts without a distractor are skipped', async () => {
      const choices = await roomQuestions('겹치는 정답', [
        { front: 'A', back: '첫째 / 둘째' },
        { front: 'Ａ', back: '셋째' },
        { front: 'B', back: '둘째' },
        { front: 'C', back: '셋째' },
      ]);
      assert.deepEqual(new Set(choices.keys()), new Set(['B', 'C']));
      assert.deepEqual(new Set(choices.get('B')), new Set(['둘째', '셋째']));
      const forC = choices.get('C');
      assert.equal(forC.length, 2);
      assert(forC.includes('셋째'));
    });
  } finally {
    await getPool().end();
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
    if (previousDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabase;
  }
});
