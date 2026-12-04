import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptedAnswers, answerMatches, exampleParts, firstAnswer } from '../lib/card-answers.js';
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

test('dictionary part-of-speech labels are optional and each listed gloss is an answer', () => {
  const single = '[동] 계속하다';
  assert.equal(firstAnswer(single), '계속하다');
  for (const answer of ['계속하다', '[동] 계속하다', '［동사］계속하다', 'v. 계속하다']) {
    assert.equal(answerMatches(answer, single), true);
  }

  const mixed = 'v. 생기다, 일어나다 n. 줄기, 대';
  assert.equal(firstAnswer(mixed), '생기다');
  assert.deepEqual(acceptedAnswers(mixed).slice(0, 4), ['생기다', '일어나다', '줄기', '대']);
  for (const answer of ['생기다', '일어나다', '줄기', '대', 'v. 일어나다', 'n. 줄기', '생기다, 일어나다', 'v. 일어나다 n. 줄기', mixed]) {
    assert.equal(answerMatches(answer, mixed), true, answer);
  }
  for (const answer of ['생기다, 뿌리', 'v. 생기다 n. 뿌리', '생기다일어나다', 'v.']) {
    assert.equal(answerMatches(answer, mixed), false, answer);
  }

  const severalLabels = 'a. 고운 adj. 예쁜 n. 장식';
  assert.equal(firstAnswer(severalLabels), '고운');
  assert.equal(answerMatches('adj. 예쁜', severalLabels), true);
  assert.equal(answerMatches('장식', severalLabels), true);
  assert.equal(firstAnswer('【동.】[자동사] 달리다 ［명사］경주'), '달리다');
  assert.equal(answerMatches('[명] 경주', '【동.】[자동사] 달리다 ［명사］경주'), true);
});

test('literal answers, numeric punctuation and bracketed expressions retain their meaning', () => {
  assert.equal(firstAnswer('a.'), 'a.');
  assert.equal(firstAnswer('a. n.'), 'a. n.');
  assert.equal(firstAnswer('a. 2'), 'a. 2');
  assert.equal(answerMatches('a', 'a.'), true);
  assert.equal(answerMatches('2', 'a. 2'), false);
  assert.equal(answerMatches('대답', '문항 a. 대답'), false);
  assert.equal(answerMatches('사과', '사과(과일, 재료).'), true);
  assert.equal(answerMatches('재료', '사과(과일, 재료).'), false);
  assert.equal(answerMatches('run, sprint', 'run, sprint'), true);
  assert.equal(firstAnswer('1,234.50, 많은 수'), '1,234.50');
  assert.equal(answerMatches('1234.50', '1,234.50, 많은 수'), true);
  assert.equal(answerMatches('많은 수', '1,234.50, 많은 수'), true);
  assert.equal(answerMatches('10.5', '1.05'), false);
  assert.equal(answerMatches('5', '.5'), false);
  assert.equal(answerMatches('hello2', 'hello.2'), true);

  for (const [expected, answer] of [
    ['(a+b)^2', '^2'], ['[x]', 'x'], ['[n]', 'n'], ['[1, 2]', '2'],
    ['f(x, y)', 'f'], ['f(x, y)', 'f(xy)'], ['x - y', 'xy'], ['a / b', 'b'],
  ]) {
    assert.equal(firstAnswer(expected), expected);
    assert.equal(answerMatches(answer, expected), false, expected);
  }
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
