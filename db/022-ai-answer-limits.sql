-- How long one AI helper answer may run, chosen by the administrator on the AI settings screen
-- (see lib/ai-assistant.js): letters of text, lines of code, and the output tokens Claude may
-- spend. The defaults are the limits the app had before they could be changed.
ALTER TABLE ai_settings
    ADD COLUMN answer_length integer NOT NULL DEFAULT 5000 CHECK (answer_length BETWEEN 500 AND 50000),
    ADD COLUMN code_lines integer NOT NULL DEFAULT 30 CHECK (code_lines BETWEEN 5 AND 500),
    ADD COLUMN answer_tokens integer NOT NULL DEFAULT 6000 CHECK (answer_tokens BETWEEN 500 AND 64000);
