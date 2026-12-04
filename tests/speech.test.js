import assert from "node:assert/strict";
import test from "node:test";
import {chooseVoice, rankVoices, saveVoiceName, savedVoiceName, voiceLabel, voiceScore} from "../components/speech.js";

const voice = (name, lang, localService = true) => ({name, lang, localService, voiceURI: name});

// What Chrome on a Mac lists for English: novelty voices, plain Apple voices, Google network voices.
const macChrome = [
  voice("Albert", "en-US"), voice("Bad News", "en-US"), voice("Fred", "en-US"), voice("Zarvox", "en-US"),
  voice("Daniel", "en-GB"), voice("Samantha", "en-US"), voice("Google US English", "en-US", false),
  voice("Google UK English Female", "en-GB", false), voice("Yuna", "ko-KR"), voice("Google 한국의", "ko-KR", false),
];
// What Edge on Windows lists: the old desktop voices and the online Natural voices.
const edge = [
  voice("Microsoft David - English (United States)", "en-US"), voice("Microsoft Zira - English (United States)", "en-US"),
  voice("Microsoft Ava Online (Natural) - English (United States)", "en-US", false),
  voice("Microsoft Libby Online (Natural) - English (United Kingdom)", "en-GB", false),
  voice("Microsoft Heami - Korean (Korean)", "ko-KR"), voice("Microsoft SunHi Online (Natural) - Korean (Korea)", "ko-KR", false),
];

test("the most natural voice for the card's language is chosen", () => {
  assert.equal(chooseVoice(macChrome, "en-US").name, "Google US English");
  assert.equal(chooseVoice(macChrome, "ko-KR").name, "Google 한국의");
  assert.equal(chooseVoice(edge, "en-US").name, "Microsoft Ava Online (Natural) - English (United States)");
  assert.equal(chooseVoice(edge, "ko-KR").name, "Microsoft SunHi Online (Natural) - Korean (Korea)");
  // Apple's Premium and Enhanced voices beat its plain ones.
  assert.equal(chooseVoice([voice("Samantha", "en-US"), voice("Ava (Premium)", "en-US")], "en-US").name, "Ava (Premium)");
  assert.equal(chooseVoice([voice("Fred", "en-US"), voice("Samantha (Enhanced)", "en-US"), voice("Samantha", "en-US")], "en-US").name, "Samantha (Enhanced)");
});

test("novelty, eSpeak and other-language voices are never picked", () => {
  const ranked = rankVoices(macChrome, "en-US").map(item => item.name);
  assert.deepEqual(ranked.filter(name => /Albert|Bad News|Fred|Zarvox|Yuna|한국/.test(name)), []);
  assert.equal(ranked[0], "Google US English");
  // The card's own accent comes before another one at the same quality.
  assert.ok(ranked.indexOf("Samantha") < ranked.indexOf("Daniel"));
  assert.equal(voiceScore(voice("eSpeak English", "en"), "en-US"), -100);
  assert.equal(voiceScore(voice("Yuna", "ko-KR"), "en-US"), -Infinity);
  // With only robotic voices the browser's default speaks.
  assert.equal(chooseVoice([voice("Bubbles", "en-US"), voice("Trinoids", "en-US")], "en-US"), null);
  assert.equal(chooseVoice([], "en-US"), null);
});

test("a chosen voice is used while the browser still has it", () => {
  assert.equal(chooseVoice(macChrome, "en-US", "Daniel").name, "Daniel");
  assert.equal(chooseVoice(macChrome, "en-US", "Gone Voice").name, "Google US English");
  // A voice of another language can't be chosen for this one.
  assert.equal(chooseVoice(macChrome, "en-US", "Yuna").name, "Google US English");
});

test("voice names drop what Edge adds, and choices are kept per language", () => {
  assert.equal(voiceLabel(edge[2]), "Ava Online (Natural)");
  assert.equal(voiceLabel(macChrome[5]), "Samantha");
  const data = new Map();
  globalThis.localStorage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)};
  try {
    saveVoiceName("en-US", "Samantha");
    saveVoiceName("ko-KR", "Yuna");
    assert.equal(savedVoiceName("en-GB"), "Samantha");
    assert.equal(savedVoiceName("ko-KR"), "Yuna");
    saveVoiceName("en-US", "");
    assert.equal(savedVoiceName("en-US"), "");
  } finally {
    delete globalThis.localStorage;
  }
});
