import assert from 'node:assert/strict';
import test from 'node:test';
import { answerMatches, exampleParts, firstAnswer } from '../lib/card-answers.js';
import { cardRecords, parseCardText } from '../lib/card-text.js';

test('typed answers forgive case, spacing and punctuation but not a changed formula', () => {
  const accepted = [
    ['Ice cream', 'icecream'], ['Hello.', ' hello '], ['well-known', 'well known'], ["don't", 'dont'],
    ['ＡＢＣ', 'abc'], ['사과, 능금', '능금'], ['사과(과일)', '사과'], ['run / sprint', 'sprint'],
    ['빠른; 신속한', '신속한'], ['1,000', '1000'], ['x = -b/2a', 'x=-b/2a'],
  ];
  for (const [expected, value] of accepted) assert.equal(answerMatches(value, expected), true, `${value} for ${expected}`);
  const rejected = [['x = -b/2a', 'x=b/2a'], ['x = -b/2a', '2a'], ['1,000', '1'], ['apple', 'appl'], ['숲', ''], ['(a+b)^2', 'a+b^2']];
  for (const [expected, value] of rejected) assert.equal(answerMatches(value, expected), false, `${value} for ${expected}`);
  assert.equal(firstAnswer('사과, 능금'), '사과');
  assert.equal(firstAnswer('x = -b/2a'), 'x = -b/2a');
});

test('example sentences mark the card word, including other forms of it', () => {
  const hits = (example, word) => exampleParts(example, word).filter((part) => part.hit).map((part) => part.text);
  assert.deepEqual(hits('She studies every day.', 'study'), ['studies']);
  assert.deepEqual(hits('I am making dinner. Make it quick.', 'make'), ['making', 'Make']);
  assert.deepEqual(hits('나는 밥을 먹었다.', '먹다'), ['먹었다']);
  assert.deepEqual(hits('Take it easy, please.', 'take it easy'), ['Take it easy']);
  assert.deepEqual(hits('A remark (a + b) here', 'a + b'), ['a + b']);
  assert.deepEqual(exampleParts('No match here.', 'forest'), [{ text: 'No match here.', hit: false }]);
  assert.equal(exampleParts('', 'forest')[0].text, '');
});

test('card rows follow a header in any order, or the fixed column order without one', () => {
  assert.deepEqual(cardRecords(parseCardText('예문\t뜻\t단어\nI run daily.\t달리다\trun')), [
    { front: 'run', back: '달리다', pronunciation: '', frontImage: '', backImage: '', example: 'I run daily.' },
  ]);
  assert.deepEqual(cardRecords([['forest', '숲', 'fo-rest', '', '', 'The forest is dark.']])[0],
    { front: 'forest', back: '숲', pronunciation: 'fo-rest', frontImage: '', backImage: '', example: 'The forest is dark.' });
});
