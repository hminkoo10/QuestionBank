CREATE TABLE class_materials (
  id uuid PRIMARY KEY,
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('cards', 'pdf', 'link', 'passage', 'assignment', 'notice')),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  content text NOT NULL DEFAULT '',
  url text,
  cards jsonb NOT NULL DEFAULT '[]',
  published boolean NOT NULL DEFAULT false,
  due_at timestamptz,
  points integer NOT NULL DEFAULT 100 CHECK (points BETWEEN 1 AND 10000),
  allow_late boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(cards) = 'array')
);

CREATE INDEX class_materials_class_updated_idx ON class_materials (class_id, updated_at DESC);

CREATE TABLE material_files (
  material_id uuid PRIMARY KEY REFERENCES class_materials(id) ON DELETE CASCADE,
  name text NOT NULL,
  body bytea NOT NULL,
  CHECK (octet_length(body) BETWEEN 5 AND 10485760)
);

CREATE TABLE card_progress (
  material_id uuid NOT NULL REFERENCES class_materials(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id uuid NOT NULL,
  repetitions integer NOT NULL DEFAULT 0,
  correct integer NOT NULL DEFAULT 0,
  streak integer NOT NULL DEFAULT 0,
  interval_days integer NOT NULL DEFAULT 0,
  due_at timestamptz NOT NULL DEFAULT now(),
  last_reviewed_at timestamptz,
  mode text,
  result text,
  PRIMARY KEY (material_id, student_id, card_id)
);

CREATE TABLE assignment_submissions (
  material_id uuid NOT NULL REFERENCES class_materials(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  score integer,
  feedback text NOT NULL DEFAULT '',
  graded_at timestamptz,
  graded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (material_id, student_id)
);

CREATE TABLE class_material_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  material_id uuid NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mcp_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  digest bytea NOT NULL UNIQUE,
  label text NOT NULL,
  credential_epoch integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE INDEX mcp_tokens_user_idx ON mcp_tokens (user_id);
