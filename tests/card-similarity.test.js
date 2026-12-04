import assert from 'node:assert/strict';
import test from 'node:test';
import { cardAnswerKeys, chooseCardDistractors, rankSimilarCards } from '../lib/card-similarity.js';

test('cards with similar spelling or wording rank above unrelated cards', () => {
  const distant = { id: 'distant', front: 'moon', back: '달' };
  const adopt = { id: 'adopt', front: 'adopt', back: '채택하다' };
  const adapt = { id: 'adapt', front: 'adapt', back: '적응하다' };
  assert.deepEqual(rankSimilarCards(adapt, [distant, adopt]), [adopt, distant]);

  const affect = { id: 'affect', front: 'ＡＦＦＥＣＴ', back: '어떤 대상에 영향을 주다' };
  const effect = { id: 'effect', front: 'effect', back: '결과' };
  const influence = { id: 'influence', front: 'influence', back: '계획에 영향을 주다' };
  const candidates = [distant, effect, influence];
  const ranked = rankSimilarCards(affect, candidates);
  assert.deepEqual(new Set(ranked.slice(0, 2)), new Set([effect, influence]));
  assert.strictEqual(ranked[2], distant);
  assert.strictEqual(candidates[0], distant);
});

test('distractors exclude the correct card, its aliases, and aliases shared by other choices', () => {
  const card = { id: 'apple', front: 'apple', back: '사과(과일)' };
  const sameId = { ...card, back: '다른 내용' };
  const answerAlias = { id: 'apples', front: 'apples', back: '사과, 능금' };
  const lateAlias = { id: 'app', front: 'app', back: `${'설'.repeat(3900)}; 사과` };
  const related = { id: 'apply', front: 'apply', back: '지원하다 / 신청하다' };
  const relatedAlias = { id: 'applied', front: 'applied', back: '신청하다(양식)' };
  const fallback = { id: 'fallback', front: 'fox', back: '여우' };
  assert.deepEqual(
    chooseCardDistractors(card, [card, sameId, answerAlias, lateAlias, fallback, relatedAlias, related]),
    [related, fallback],
  );
});

test('reverse choices also respect alternate correct answers and literal punctuation', () => {
  const card = { id: 'one', front: 'go', back: '이동하다' };
  const alternate = { id: 'two', front: 'walk (on foot)', back: '걷다' };
  const question = { id: 'three', front: '?', back: '물음표' };
  const duplicate = { id: 'four', front: '？', back: '질문 기호' };
  const exclamation = { id: 'five', front: '!', back: '느낌표' };
  assert.deepEqual(cardAnswerKeys(' ？ '), ['?']);
  assert.deepEqual(
    chooseCardDistractors(card, [alternate, question, duplicate, exclamation], {
      answerSide: 'front', validAnswers: ['walk / travel'], limit: 2,
    }),
    [question, exclamation],
  );
});

test('distractors fall back to the input order and honor the requested limit', () => {
  const card = { id: 'first', front: 'adapt', back: '적응' };
  const fallback = [
    { id: 'two', front: 'moon', back: '달' },
    { id: 'three', front: 'fox', back: '여우' },
    { id: 'four', front: 'bus', back: '버스' },
  ];
  assert.deepEqual(rankSimilarCards(card, fallback), fallback);
  assert.deepEqual(chooseCardDistractors(card, fallback, { limit: 2 }), fallback.slice(0, 2));
  assert.deepEqual(chooseCardDistractors(card, fallback, { limit: 0 }), []);
  fallback[2].front = 'adopt';
  assert.strictEqual(rankSimilarCards(card, fallback)[0], fallback[2]);
});
