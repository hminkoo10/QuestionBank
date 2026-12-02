-- Whether a learner's latest answer for a card was right in each study family:
-- memorize (flip cards, review), recall (choices) and spell (typed answers).
CREATE TABLE card_mode_results (
  material_id uuid NOT NULL REFERENCES class_materials(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('memorize', 'recall', 'spell')),
  passed boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, student_id, card_id, mode)
);

-- Seed each family from the last recorded answer so existing learners keep their place.
INSERT INTO card_mode_results (material_id, student_id, card_id, mode, passed, updated_at)
SELECT material_id, student_id, card_id,
  CASE WHEN mode IN ('flip', 'review') THEN 'memorize'
       WHEN mode IN ('multiple', 'match') THEN 'recall'
       ELSE 'spell' END,
  result IN ('good', 'easy'), COALESCE(last_reviewed_at, now())
FROM card_progress
WHERE result IS NOT NULL AND mode IN ('flip', 'review', 'multiple', 'match', 'write', 'spell', 'listen', 'test');

-- Matching game records are timed to a tenth of a second.
ALTER TABLE card_study_sessions ADD COLUMN duration_ms integer
  CHECK (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 86400000);
