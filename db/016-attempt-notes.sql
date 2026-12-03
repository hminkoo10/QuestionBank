-- What a student has on the attempt screen besides the answers: pen and highlighter notes,
-- memos, the questions flagged to look at again and where they were. Saved to the account
-- (임시저장) so the attempt goes on from another browser; removed when the attempt ends.
CREATE TABLE exam_attempt_notes (
    attempt_id uuid PRIMARY KEY REFERENCES exam_attempts(id) ON DELETE CASCADE,
    notes jsonb NOT NULL DEFAULT '{}'::jsonb,
    flags jsonb NOT NULL DEFAULT '[]'::jsonb,
    position integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
);
