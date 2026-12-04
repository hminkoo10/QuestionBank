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
// One question and its answer: the longest message a student may send, and how much of the
// conversation goes back to the AI with each new question.
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_HISTORY_MESSAGES = 16;
// How much of each earlier answer goes back to the AI with the next question.
export const HISTORY_ANSWER_LENGTH = 8000;
// Off-topic questions (not about studying) a student may ask before the helper stops for the day.
export const WARNING_LIMIT = 3;
