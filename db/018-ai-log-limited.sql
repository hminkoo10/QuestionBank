-- An AI helper answer the server cut short for running too long (see lib/ai-assistant.js),
-- kept apart in the AI log so the administrator can see who keeps asking for long code or text.
ALTER TABLE ai_log DROP CONSTRAINT ai_log_status_check;
ALTER TABLE ai_log ADD CONSTRAINT ai_log_status_check
    CHECK (status IN ('ok', 'off_topic', 'refused', 'error', 'stopped', 'limited'));
