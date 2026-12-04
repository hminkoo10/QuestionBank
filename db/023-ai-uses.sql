-- Each use of the AI (essay grading, questions the AI must work out itself, other questions) has
-- its own model and thinking effort, chosen by the administrator (see AI_USES in
-- lib/ai-options.js): {"grading": {"model": "", "effort": "high"}, ...}. A use left out takes the
-- main model and its default effort.
ALTER TABLE ai_settings ADD COLUMN uses jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(uses) = 'object');

-- Claude's current models always think before answering, and the thinking counts against the
-- output tokens: the old default (6,000) left too little room for it. A limit someone chose is kept.
UPDATE ai_settings SET answer_tokens = 16000 WHERE answer_tokens = 6000;
UPDATE ai_settings SET answer_tokens = 1000 WHERE answer_tokens < 1000;
ALTER TABLE ai_settings ALTER COLUMN answer_tokens SET DEFAULT 16000;
ALTER TABLE ai_settings DROP CONSTRAINT ai_settings_answer_tokens_check;
ALTER TABLE ai_settings ADD CONSTRAINT ai_settings_answer_tokens_check CHECK (answer_tokens BETWEEN 1000 AND 64000);
