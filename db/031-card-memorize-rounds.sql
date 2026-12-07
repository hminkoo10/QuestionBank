-- 암기 회차: how many full passes of 암기 a learner has finished with each card. 암기 picks up
-- with the cards not yet memorized in the current pass, and once every card being studied is
-- memorized the next pass (2회차, 3회차, ...) starts over with all of them.
ALTER TABLE card_mode_results ADD COLUMN rounds integer NOT NULL DEFAULT 0
  CHECK (rounds BETWEEN 0 AND 1000);

-- A card already memorized has finished its first pass.
UPDATE card_mode_results SET rounds = 1 WHERE mode = 'memorize' AND passed;
