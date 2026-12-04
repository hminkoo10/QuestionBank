import { acceptedAnswers } from './card-answers.js';

const comparisonLength = 256;
const descriptions = new WeakMap();

function describe(text) {
  const sample = String(text ?? '').slice(0, comparisonLength).normalize('NFKC').toLocaleLowerCase();
  const words = new Set(sample.match(/[\p{L}\p{N}]+/gu) ?? []);
  const bigrams = new Set();
  for (const word of words) {
    const letters = ['^', ...word, '$'];
    for (let index = 1; index < letters.length; index++) {
      bigrams.add(letters[index - 1] + letters[index]);
    }
  }
  return { words, bigrams };
}

function describeCard(card) {
  const { front, back } = card;
  const cached = descriptions.get(card);
  if (cached && cached.front === front && cached.back === back) return cached;
  // A deck can be ranked once per question. Reuse profiles while the two faces stay the same.
  const profile = { front, back, spelling: describe(front), expression: describe(back) };
  descriptions.set(card, profile);
  return profile;
}

function overlap(left, right) {
  if (!left.size || !right.size) return 0;
  if (left.size > right.size) [left, right] = [right, left];
  let shared = 0;
  for (const item of left) if (right.has(item)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

function similarity(left, right) {
  return Math.max(overlap(left.words, right.words), overlap(left.bigrams, right.bigrams));
}

export function rankSimilarCards(card, candidates) {
  const target = describeCard(card);
  return candidates.map((candidate) => {
    const option = describeCard(candidate);
    const score = 0.55 * similarity(target.spelling, option.spelling) + 0.45 * similarity(target.expression, option.expression);
    return { candidate, score };
  }).sort((left, right) => right.score - left.score).map(({ candidate }) => candidate);
}

export function cardAnswerKeys(value) {
  const keys = acceptedAnswers(value);
  if (keys.length) return keys;
  // Literal punctuation still makes a visible choice even when typed-answer comparison ignores it.
  const literal = String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  return literal ? [literal] : [];
}

export function chooseCardDistractors(card, candidates, { answerSide = 'back', validAnswers = [], limit = 3 } = {}) {
  if (limit <= 0) return [];
  const taken = new Set([card[answerSide], ...validAnswers].flatMap(cardAnswerKeys));
  const choices = [];
  for (const candidate of rankSimilarCards(card, candidates)) {
    if (candidate === card || (card.id != null && candidate.id === card.id)) continue;
    const keys = cardAnswerKeys(candidate[answerSide]);
    if (!keys.length || keys.some((key) => taken.has(key))) continue;
    choices.push(candidate);
    for (const key of keys) taken.add(key);
    if (choices.length >= limit) break;
  }
  return choices;
}
