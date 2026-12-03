-- Every request QuestionBank sends to the AI, for the site administrator: a student's question to
-- the AI helper, an essay the AI grades, an administrator's connection test. It keeps who asked,
-- about which exam question, what came of it, which model answered, the tokens it took and how
-- long it ran, with the question and the answer. Entries older than 90 days are removed.
CREATE TABLE ai_log (
    id bigserial PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    kind text NOT NULL CHECK (kind IN ('chat', 'grade', 'test')),
    status text NOT NULL CHECK (status IN ('ok', 'off_topic', 'refused', 'error', 'stopped')),
    -- Who asked: the student (or teacher) asking the helper, the teacher asking for a grade, or
    -- NULL when the AI grades a submission by itself. The attempt says whose answer it was.
    user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    class_id uuid REFERENCES classes(id) ON DELETE SET NULL,
    exam_id uuid REFERENCES exams(id) ON DELETE SET NULL,
    attempt_id uuid REFERENCES exam_attempts(id) ON DELETE SET NULL,
    -- Kept as written then, so the entry still reads after the exam is gone.
    exam_title text NOT NULL DEFAULT '',
    question_number text NOT NULL DEFAULT '',
    provider text NOT NULL DEFAULT '',
    model text NOT NULL DEFAULT '',
    input_tokens integer,
    output_tokens integer,
    duration_ms integer NOT NULL DEFAULT 0,
    prompt text NOT NULL DEFAULT '',
    reply text NOT NULL DEFAULT '',
    error text NOT NULL DEFAULT ''
);

CREATE INDEX ai_log_by_time ON ai_log (created_at DESC);
CREATE INDEX ai_log_by_user ON ai_log (user_id, id DESC);
