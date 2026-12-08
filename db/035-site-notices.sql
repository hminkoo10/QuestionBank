-- 관리자 공지: notices the site administrators post for everyone, shown at the top of 내 클래스.
-- A notice can be hidden without deleting it, and can take itself down at ends_at.
CREATE TABLE site_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  important boolean NOT NULL DEFAULT false,
  visible boolean NOT NULL DEFAULT true,
  ends_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX site_notices_shown_idx ON site_notices (created_at DESC) WHERE visible;
