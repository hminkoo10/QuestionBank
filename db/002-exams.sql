CREATE TABLE IF NOT EXISTS exams (
  id uuid PRIMARY KEY,
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  draft jsonb NOT NULL,
  current_version integer,
  published_at timestamptz,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS exams_by_class ON exams (class_id, created_at DESC);

CREATE TABLE IF NOT EXISTS exam_versions (
  exam_id uuid NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  content jsonb NOT NULL,
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (exam_id, version)
);

CREATE TABLE IF NOT EXISTS exam_attempts (
  id uuid PRIMARY KEY,
  exam_id uuid NOT NULL,
  exam_version integer NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  expires_at timestamptz,
  submitted_at timestamptz,
  status text NOT NULL CHECK (status IN ('active', 'submitted', 'graded')),
  layout jsonb NOT NULL,
  answers jsonb NOT NULL DEFAULT '{}',
  grades jsonb NOT NULL DEFAULT '{}',
  FOREIGN KEY (exam_id, exam_version) REFERENCES exam_versions(exam_id, version) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS exam_attempts_by_exam ON exam_attempts (exam_id, user_id, started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS exam_attempts_one_active ON exam_attempts (exam_id, user_id) WHERE status = 'active';
