-- The longest question a student may send to the AI helper, in letters, chosen by the
-- administrator on the AI settings screen (see QUESTION_LENGTH in lib/ai-options.js).
-- 0 means no limit; the default is the limit the app had before it could be changed.
ALTER TABLE ai_settings
    ADD COLUMN question_length integer NOT NULL DEFAULT 2000
        CHECK (question_length = 0 OR question_length BETWEEN 100 AND 20000);
