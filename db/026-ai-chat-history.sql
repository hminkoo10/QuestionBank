-- People see their own earlier conversations with the AI helper again when they open it. The log
-- keeps which exam question or flashcard each question was about (NULL for questions asked before
-- this was kept; '' for a question about a whole material) and whether the asker cleared that
-- conversation from their chat. A cleared entry stays in the administrator's AI log.
ALTER TABLE ai_log ADD COLUMN item_id text;
ALTER TABLE ai_log ADD COLUMN cleared boolean NOT NULL DEFAULT false;
