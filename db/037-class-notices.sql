-- 클래스 공지: notices a class's teachers post for its members, shown at the top of the class.
-- A notice can be hidden without deleting it, and can take itself down at ends_at.
CREATE TABLE class_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  important boolean NOT NULL DEFAULT false,
  visible boolean NOT NULL DEFAULT true,
  ends_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX class_notices_class_idx ON class_notices (class_id, created_at DESC);
