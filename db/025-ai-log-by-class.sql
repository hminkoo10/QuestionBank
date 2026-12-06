-- A class's teachers read the questions asked to the AI helper in their class, newest first.
CREATE INDEX ai_log_by_class ON ai_log (class_id, id DESC);
