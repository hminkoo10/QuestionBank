-- Per-user learning history; existing report indexes lead with the exam, deck, or room.
CREATE INDEX exam_attempts_user_activity_idx ON exam_attempts
  (user_id, (COALESCE(submitted_at, started_at)) DESC, id DESC);
CREATE INDEX card_progress_student_activity_idx ON card_progress
  (student_id, material_id) WHERE repetitions > 0 AND last_reviewed_at IS NOT NULL;
CREATE INDEX card_study_sessions_student_activity_idx ON card_study_sessions
  (student_id, completed_at DESC, id DESC, material_id DESC);
CREATE INDEX assignment_submissions_student_activity_idx ON assignment_submissions
  (student_id, (COALESCE(graded_at, submitted_at)) DESC, material_id DESC);
CREATE INDEX card_live_participants_user_idx ON card_live_participants (user_id, room_id);
