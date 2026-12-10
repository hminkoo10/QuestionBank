-- An AI log entry can point at a class, one of its exams and a student's attempt at once. Deleting
-- the class removes all three, and PostgreSQL clears the entry's links one at a time: an entry
-- already changed in the transaction is checked again on the next change, against a link not yet
-- cleared, and the whole delete failed. Checking the links when the transaction commits, after
-- every one of them is cleared, lets a class (or an exam, material or account) go with its log
-- entries kept and unlinked.
ALTER TABLE ai_log ALTER CONSTRAINT ai_log_user_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE ai_log ALTER CONSTRAINT ai_log_class_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE ai_log ALTER CONSTRAINT ai_log_exam_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE ai_log ALTER CONSTRAINT ai_log_attempt_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE ai_log ALTER CONSTRAINT ai_log_material_id_fkey DEFERRABLE INITIALLY DEFERRED;
