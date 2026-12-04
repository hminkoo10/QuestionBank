// The AIs an administrator can pick for the AI helper beside exam explanations. Shared by the
// settings screen and the server. Every provider but Claude is reached through its
// OpenAI-compatible endpoint; "compatible" covers any other service with such an endpoint
// (Groq, DeepSeek, OpenRouter, a local Ollama and so on).
export const AI_PROVIDERS = {
  anthropic: {
    label: 'Claude (Anthropic)',
    defaultModel: 'claude-opus-5-5',
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
    images: true,
  },
  openai: {
    label: 'ChatGPT (OpenAI)',
    baseUrl: 'https://api.openai.com/v1',
    modelHint: '예: gpt-5-mini',
    images: true,
  },
  gemini: {
    label: 'Gemini (Google)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    modelHint: '예: gemini-2.5-flash',
    images: true,
  },
  compatible: {
    label: '기타 (OpenAI 호환 API)',
    modelHint: '그 서비스의 모델 이름',
    baseUrlHint: '예: https://api.groq.com/openai/v1',
    // Whether a model there reads pictures is unknown, so a question's picture is described instead.
    images: false,
  },
};

export const DEFAULT_DAILY_LIMIT = 30;
export const MAX_DAILY_LIMIT = 1000;
// How long one answer may run, which the administrator can change (db/022-ai-answer-limits.sql
// holds the same bounds). The rules ask for short answers and a study answer is a few hundred
// letters; even a long step-by-step solution stays well under the defaults. An answer that runs
// past them is cut, which stops a student from drawing out a whole program or essay.
export const ANSWER_LIMITS = {
  // Letters of one answer, code included.
  answerLength: { column: 'answer_length', default: 5000, min: 500, max: 50000, label: '한 답변의 글자 수' },
  // Lines of code in one answer: at least this many, or 10 more than the longest code the question
  // itself has, so the AI can always show a corrected version of the student's own code.
  codeLines: { column: 'code_lines', default: 30, min: 5, max: 500, label: '한 답변의 코드 줄 수' },
  // Output tokens Claude may spend on one answer, its thinking included: Claude's current models
  // always think first. Other services are stopped by the server alone.
  answerTokens: { column: 'answer_tokens', default: 16000, min: 1000, max: 64000, label: '한 답변의 출력 토큰' },
};

// What the AI is used for, each with its own model (empty: the main model) and how hard it thinks
// before answering. Thinking pays off where the AI must work the answer out itself; where it
// explains an answer key it already has, a light touch is quicker and costs less.
export const AI_USES = {
  grading: {
    label: '서술형 AI 채점', effort: 'high',
    hint: '채점 기준과 답안을 꼼꼼히 맞춰 봐야 하고, 학생이 글자가 나오기를 기다리는 화면이 아니에요.',
  },
  solve: {
    label: 'AI 도우미 · 직접 풀어야 하는 질문', effort: 'high',
    hint: '해설이 없는 문항, 코드가 들어 있는 문항·자료, Claude가 읽는 PDF 자료',
  },
  explain: {
    label: 'AI 도우미 · 그 밖의 질문', effort: 'low',
    hint: '해설이 있는 문항, 암기카드·지문·링크·과제·공지',
  },
};
// How hard the AI thinks. Claude takes all five; other services take low to high, and a model that
// does not think at all is asked without it.
export const AI_EFFORTS = { '': '모델 기본값', low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };
// The longest question a student may send, in letters. The administrator can change it, or switch
// it off (0); a question then only has to fit in one request (QUESTION_HARD_LENGTH).
// db/024-ai-question-length.sql holds the same bounds.
export const QUESTION_LENGTH = { column: 'question_length', default: 2000, min: 100, max: 20000, label: '질문 글자 수' };
export const QUESTION_HARD_LENGTH = 100000;
// The limit a saved value sets: a number of letters, or null for none.
export const questionLimit = value => value === 0 ? null : Number.isInteger(value) ? value : QUESTION_LENGTH.default;
// How much of the conversation goes back to the AI with each new question.
export const MAX_HISTORY_MESSAGES = 16;
// How much of each earlier answer goes back to the AI with the next question.
export const HISTORY_ANSWER_LENGTH = 8000;
// Off-topic questions (not about studying) a student may ask before the helper stops for the day.
export const WARNING_LIMIT = 3;
