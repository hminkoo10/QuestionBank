-- The AI helper answers only questions about studying. Each question the AI finds off-topic is a
-- warning; warnings add up across days, and the third blocks the helper for the rest of that
-- day (Korean time) and starts the count again. An administrator can lift a block.
CREATE TABLE ai_warnings (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    warnings integer NOT NULL DEFAULT 0,
    total integer NOT NULL DEFAULT 0,
    blocked_on date,
    last_question text NOT NULL DEFAULT '',
    warned_at timestamptz NOT NULL DEFAULT now()
);
