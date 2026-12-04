import assert from 'node:assert/strict';
import test from 'node:test';
import { CLASS_COLORS, CLASS_SUBJECTS, classTheme, guessSubject, themeField } from '../lib/class-themes.js';

test('a class without a chosen subject is guessed from its name, then its description', () => {
  assert.equal(guessSubject('고2 수학 실전반'), 'math');
  assert.equal(guessSubject('국어 비공개반'), 'korean');
  // The longest word found decides: 영문법 holds 문법 (국어) but is English.
  assert.equal(guessSubject('영문법 기초'), 'english');
  assert.equal(guessSubject('Python Coding Club'), 'computing');
  assert.equal(guessSubject('3반 자습', '물리학 Ⅰ 개념 정리'), 'science');
  assert.equal(guessSubject('Start here'), 'general');
  assert.equal(guessSubject('', null), 'general');
});

test('the color follows the subject unless the teacher picked one', () => {
  const guessed = classTheme({ name: '세계사 탐구' });
  assert.deepEqual([guessed.subject, guessed.subjectLabel, guessed.color, guessed.chosenSubject, guessed.chosenColor], ['history', '역사', 'brown', false, false]);
  assert.equal(guessed.ink, CLASS_COLORS.brown.ink);
  const chosen = classTheme({ name: '세계사 탐구', subject: 'music', color: 'teal' });
  assert.deepEqual([chosen.subject, chosen.color, chosen.chosenSubject, chosen.chosenColor], ['music', 'teal', true, true]);
  // Values the app no longer knows fall back to the guess.
  assert.deepEqual([classTheme({ name: '수학', subject: 'alchemy', color: 'gold' }).subject, classTheme({ name: '수학', color: 'gold' }).color], ['math', 'blue']);
  for (const subject of CLASS_SUBJECTS) assert.ok(CLASS_COLORS[subject.color], subject.key);
});

test('form values: empty means guess it, unknown values are refused', () => {
  assert.equal(themeField(undefined, 'subject'), undefined);
  assert.equal(themeField('', 'subject'), null);
  assert.equal(themeField(null, 'color'), null);
  assert.equal(themeField('math', 'subject'), 'math');
  assert.equal(themeField('teal', 'color'), 'teal');
  assert.equal(themeField('teal', 'subject'), false);
  assert.equal(themeField('toString', 'color'), false);
  assert.equal(themeField(3, 'color'), false);
});
