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
  // Output tokens Claude may spend on one answer. Other services are stopped by the server alone,
  // since their reasoning models count hidden thinking against a token limit.
  answerTokens: { column: 'answer_tokens', default: 6000, min: 500, max: 64000, label: '한 답변의 출력 토큰' },
};
// One question and its answer: the longest message a student may send, and how much of the
// conversation goes back to the AI with each new question.
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_HISTORY_MESSAGES = 16;
// How much of each earlier answer goes back to the AI with the next question.
export const HISTORY_ANSWER_LENGTH = 8000;
// Off-topic questions (not about studying) a student may ask before the helper stops for the day.
export const WARNING_LIMIT = 3;
