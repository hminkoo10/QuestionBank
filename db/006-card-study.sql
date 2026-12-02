ALTER TABLE class_materials ADD COLUMN study_goal jsonb
  CHECK (study_goal IS NULL OR jsonb_typeof(study_goal) = 'object');

CREATE TABLE card_favorites (
  material_id uuid NOT NULL REFERENCES class_materials(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, student_id, card_id)
);

CREATE TABLE card_study_sessions (
  id uuid NOT NULL,
  material_id uuid NOT NULL REFERENCES class_materials(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode text NOT NULL,
  correct integer NOT NULL,
  total integer NOT NULL CHECK (total BETWEEN 1 AND 500),
  duration_seconds integer,
  limit_seconds integer,
  completed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (correct BETWEEN 0 AND total),
  CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 86400),
  CHECK (limit_seconds IS NULL OR limit_seconds BETWEEN 1 AND 86400),
  PRIMARY KEY (material_id, student_id, id)
);

CREATE INDEX card_study_sessions_history_idx ON card_study_sessions
  (material_id, student_id, completed_at DESC, id);
