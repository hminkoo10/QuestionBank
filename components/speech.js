// Reading cards aloud with the browser's own voices. A browser lists many voices for a language,
// from robotic ones (old desktop voices, eSpeak, Apple's novelty voices) to natural ones (Edge's
// "Natural" voices, Apple's Premium and Enhanced voices, Chrome's Google voices). Without a
// choice the browser takes its default, often a robotic one, so the most natural voice is picked
// here, unless the student chose one in 학습 설정 (remembered by this browser, per language).

const novelty = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Good News|Hysterical|Jester|Organ|Pipe Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Junior|Ralph|Kathy|Grandma|Grandpa|Eddy|Flo|Reed|Rocko|Sandy|Shelley)\b/i;
// Apple's long-standing voices that sound natural even without Premium or Enhanced.
const goodApple = /^(Samantha|Ava|Allison|Susan|Zoe|Evan|Nathan|Tom|Joelle|Noelle|Yuna|Sora|Minsu|Daniel|Karen|Moira|Tessa)\b/i;

export const SPEECH_LANGUAGES = [['en', '영어', 'en-US', 'Hello! This is how words will sound.'], ['ko', '한국어', 'ko-KR', '안녕하세요. 이 목소리로 읽어 드려요.']];
const voiceKey = family => `qb:card-voice:${family}`;
const family = lang => String(lang ?? '').toLowerCase().replace('_', '-').split('-')[0];

// How natural a voice is likely to sound for `lang` ("en-US"); -Infinity for another language.
export function voiceScore(voice, lang) {
  const voiceLang = String(voice?.lang ?? '').toLowerCase().replace('_', '-');
  const wanted = String(lang).toLowerCase();
  if (family(voiceLang) !== family(wanted)) return -Infinity;
  const name = String(voice.name ?? '');
  if (novelty.test(name) || /espeak/i.test(name)) return -100;
  let score = voiceLang === wanted ? 20 : 10;
  if (/natural|neural/i.test(name)) score += 50;
  else if (/premium/i.test(name)) score += 45;
  else if (/enhanced/i.test(name)) score += 40;
  else if (/online/i.test(name)) score += 35;
  else if (/^google/i.test(name)) score += 30;
  else if (goodApple.test(name)) score += 20;
  if (voice.localService === false) score += 5;
  if (/compact/i.test(name)) score -= 10;
  if (/^Microsoft (David|Zira|Mark|Heami)\b/i.test(name)) score -= 5;
  return score;
}

// The voices for a language, the most natural first, without novelty and eSpeak voices.
export function rankVoices(voices, lang) {
  return [...(voices ?? [])]
    .map(voice => ({voice, score: voiceScore(voice, lang)}))
    .filter(item => item.score > -100)
    .sort((a, b) => b.score - a.score || String(a.voice.name).localeCompare(String(b.voice.name)))
    .map(item => item.voice);
}

// The voice to read with: the chosen one while the browser still has it, else the most natural;
// null leaves it to the browser.
export function chooseVoice(voices, lang, chosenName = '') {
  const ranked = rankVoices(voices, lang);
  return (chosenName && ranked.find(voice => voice.name === chosenName)) || ranked[0] || null;
}

// A voice's name without the language Edge and Windows add to it.
export const voiceLabel = voice => String(voice.name).replace(/\s+-\s+[^-]+\([^)]*\)\s*$/, '').replace(/^Microsoft\s+/, '');

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function savedVoiceName(lang) {
  try {
    return storage()?.getItem(voiceKey(family(lang))) ?? '';
  } catch {
    return '';
  }
}

export function saveVoiceName(lang, name) {
  try {
    if (name) storage()?.setItem(voiceKey(family(lang)), name);
    else storage()?.removeItem(voiceKey(family(lang)));
  } catch {
    // The choice still applies until the page closes.
  }
}

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
export const browserVoices = () => canSpeak() ? window.speechSynthesis.getVoices() : [];
export const languageOf = text => /[가-힣]/.test(text) ? 'ko-KR' : 'en-US';

// Reads `text` aloud in its language, with the chosen or the most natural voice.
export function speakText(text, {lang = languageOf(text), voiceName = savedVoiceName(lang), rate = 0.92} = {}) {
  if (!canSpeak()) return false;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  const voice = chooseVoice(browserVoices(), lang, voiceName);
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  utterance.rate = rate;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
  return true;
}

// Browsers load their voices after the page; this asks early, so the first word already has them.
if (canSpeak()) window.speechSynthesis.getVoices();
