CREATE TABLE exam_documents (
  id uuid PRIMARY KEY,
  exam_id uuid NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('question', 'answer', 'explanation')),
  file_name text NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 32 AND 16777216),
  pdf bytea NOT NULL CHECK (octet_length(pdf) = size),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX exam_documents_exam_idx ON exam_documents(exam_id);
