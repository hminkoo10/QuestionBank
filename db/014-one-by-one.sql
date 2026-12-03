-- 한 문제씩 풀기: a practice attempt where each question is graded, with its key and
-- explanation, as soon as the student moves on. A checked question's answer is frozen.
ALTER TABLE exam_attempts ADD COLUMN one_by_one boolean NOT NULL DEFAULT false;
-- Question id → {score, feedback} once checked ({} when it needs a teacher, as an essay does).
ALTER TABLE exam_attempts ADD COLUMN checked jsonb NOT NULL DEFAULT '{}'::jsonb;
