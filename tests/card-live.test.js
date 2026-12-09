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
    for (const file of ['001-accounts.sql', '002-exams.sql', '003-materials.sql', '006-card-study.sql', '007-card-live.sql', '021-material-news.sql', '034-card-live-auto.sql', '036-publishers.sql']) {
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
    // Everyone sees the ranking; login names and who has answered stay with the teachers.
    assert.deepEqual(answered.participants.map((person) => [person.name, person.username, person.answered]),
      [['김학생', undefined, undefined], ['최교사', undefined, undefined]]);
    assert.equal((await call(teacher, live)).room.participants[0].username, '김학생');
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

    // 자동 진행: everyone answering shows the answer, and the next question opens after the reveal.
    const fruitCards = [
      { front: 'apple', back: '사과' }, { front: 'banana', back: '바나나' },
      { front: 'grape', back: '포도' }, { front: 'peach', back: '복숭아' },
    ];
    const { material: fruit } = await call(teacher, materialPath, 'POST', { type: 'cards', title: '과일', cards: fruitCards }, 201);
    const fruitLive = `${materialPath}/${fruit.id}/live`;
    await call(teacher, `${materialPath}/${fruit.id}/publish`, 'POST', { published: true });
    await fails(() => call(teacher, fruitLive, 'POST', { secondsPerQuestion: 30, revealSeconds: 2 }), 400);
    await fails(() => call(teacher, fruitLive, 'POST', { secondsPerQuestion: 30, autoAdvance: 'yes' }), 400);
    const { room: fruitLobby } = await call(teacher, fruitLive, 'POST', { secondsPerQuestion: 30, questionCount: 2, revealSeconds: 3 }, 201);
    assert.equal(fruitLobby.autoAdvance, true);
    assert.equal(fruitLobby.revealSeconds, 3);
    const fruitRoom = fruitLobby.id;
    // 내 클래스 shows an open lobby to the class's members only.
    const lobbyRow = (await call(student, 'live-rooms')).rooms.find((entry) => entry.id === fruitRoom);
    assert.deepEqual([lobbyRow.phase, lobbyRow.className, lobbyRow.materialTitle, lobbyRow.hostName, lobbyRow.joined],
      ['lobby', '교실', '과일', '정교사', false]);
    assert.deepEqual((await call(outsider, 'live-rooms')).rooms, []);
    await call(student, `${fruitLive}/join`, 'POST', { roomId: fruitRoom });
    await call(second, `${fruitLive}/join`, 'POST', { roomId: fruitRoom });
    const { room: q1 } = await call(teacher, `${fruitLive}/start`, 'POST', { roomId: fruitRoom });
    const right = (question) => question.choices.find((option) => option.text === fruitCards.find((card) => card.front === question.prompt).back);
    const q1Right = right(q1.question);
    const q1Wrong = q1.question.choices.find((option) => option.id !== q1Right.id);
    await call(student, `${fruitLive}/answer`, 'POST', { roomId: fruitRoom, questionId: q1.question.id, choiceId: q1Right.id });
    assert.equal((await call(student, fruitLive)).room.phase, 'question', 'one of two has answered');
    const { room: allIn } = await call(second, `${fruitLive}/answer`, 'POST', { roomId: fruitRoom, questionId: q1.question.id, choiceId: q1Wrong.id });
    assert.equal(allIn.phase, 'reveal');
    assert.equal(allIn.question.correctChoiceId, q1Right.id);
    assert.deepEqual(allIn.question.stats, { participants: 2, answered: 2, correct: 1 });
    assert.deepEqual([q1Right, q1Wrong].map((option) => allIn.question.choices.find((entry) => entry.id === option.id).picks), [1, 1]);
    const untilNext = Date.parse(allIn.nextAt) - Date.parse(allIn.serverTime);
    assert.ok(untilNext > 0 && untilNext <= 3000, 'the next question opens 3 seconds after the reveal');
    assert.deepEqual(allIn.participants.map((person) => [person.name, person.gained > 0, person.lastCorrect, person.rank, person.previousRank]),
      [['김학생', true, true, 1, 1], ['박학생', false, false, 2, 1]]);
    // The teacher's late reveal names the question it was pressed on and changes nothing.
    assert.equal((await call(teacher, `${fruitLive}/reveal`, 'POST', { roomId: fruitRoom, questionIndex: 0 })).room.phase, 'reveal');
    await fails(() => call(teacher, `${fruitLive}/reveal`, 'POST', { roomId: fruitRoom, questionIndex: '0' }), 400);
    await query("UPDATE card_live_rooms SET revealed_at = revealed_at - interval '10 seconds' WHERE id=$1", [fruitRoom]);
    const { room: q2 } = await call(second, fruitLive);
    assert.deepEqual([q2.phase, q2.questionNumber, q2.question.correctChoiceId, q2.nextAt], ['question', 2, null, null]);
    assert.ok(q2.participants.every((person) => person.gained === 0 || person.name === '김학생'), 'the board still shows question 1');
    const { room: stillQ2 } = await call(teacher, `${fruitLive}/advance`, 'POST', { roomId: fruitRoom, questionIndex: 0 });
    assert.deepEqual([stillQ2.phase, stillQ2.questionNumber], ['question', 2], 'a press on the question before skips nothing');
    const running = (await call(teacher, 'live-rooms')).rooms.find((entry) => entry.id === fruitRoom);
    assert.deepEqual([running.phase, running.hostedByMe], ['question', true]);
    assert.equal((await call(student, 'live-rooms')).rooms.find((entry) => entry.id === fruitRoom).joined, true);
    assert.equal((await call(student, 'live-rooms')).rooms.some((entry) => entry.materialTitle === '동의어'), false,
      'a game the student is not in is not offered');
    // Paused: the answer stays up until the teacher moves on.
    const { room: paused } = await call(teacher, `${fruitLive}/auto`, 'POST', { roomId: fruitRoom, on: false });
    assert.equal(paused.autoAdvance, false);
    await fails(() => call(student, `${fruitLive}/auto`, 'POST', { roomId: fruitRoom, on: true }), 403);
    await call(student, `${fruitLive}/answer`, 'POST', { roomId: fruitRoom, questionId: q2.question.id, choiceId: right(q2.question).id });
    await query("UPDATE card_live_rooms SET closes_at = now() - interval '1 minute' WHERE id=$1", [fruitRoom]);
    const { room: held } = await call(student, fruitLive);
    assert.deepEqual([held.phase, held.questionNumber, held.nextAt], ['reveal', 2, null]);
    assert.deepEqual(held.question.stats, { participants: 2, answered: 1, correct: 1 });
    const { room: resumed } = await call(teacher, `${fruitLive}/auto`, 'POST', { roomId: fruitRoom, on: true });
    assert.ok(Date.parse(resumed.nextAt) - Date.parse(resumed.serverTime) > 2000, 'turned back on, the countdown starts again');
    assert.equal((await call(teacher, `${fruitLive}/advance`, 'POST', { roomId: fruitRoom, questionIndex: 1 })).room.phase, 'ended');
    // The results go over every question; the 틀린 단어 are the wrong and the missed ones.
    const { room: mine } = await call(student, fruitLive);
    assert.deepEqual(mine.review.map((item) => [item.number, item.myCorrect, item.correct, item.answered]), [[1, true, 1, 2], [2, true, 1, 1]]);
    const { room: theirs } = await call(second, fruitLive);
    assert.deepEqual(theirs.review.map((item) => [item.myChoice, item.myCorrect]), [[q1Wrong.text, false], [null, null]]);
    assert.equal((await call(student, 'live-rooms')).rooms.some((entry) => entry.id === fruitRoom), false, 'a finished room leaves 내 클래스');
    const wordlist = `${fruitLive}/wordlist?roomId=${fruitRoom}`;
    await fails(() => call(student, wordlist, 'GET', undefined, 200, true), 404);
    await fails(() => call(outsider, wordlist, 'GET', undefined, 200, true), 404);
    if (process.env.QB_CHROMIUM_PATH) {
      for (const person of [second, teacher]) {
        const pdf = await call(person, wordlist, 'GET', undefined, 200, true);
        assert.equal(pdf.headers.get('Content-Type'), 'application/pdf');
        assert.match(decodeURIComponent(pdf.headers.get('Content-Disposition')), person === teacher ? /과일 많이 틀린 단어\.pdf/ : /과일 틀린 단어장\.pdf/);
        assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
      }
    }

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
