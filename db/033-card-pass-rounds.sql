-- 리콜·스펠 회차: like 암기, 리콜 and 스펠 (with 철자 배열 and 듣고 쓰기) now go through the cards in
-- passes, picking up with the cards not yet answered right in the current one, so leaving and
-- coming back does not start over. A card already answered right has finished its first pass.
UPDATE card_mode_results SET rounds = 1 WHERE mode IN ('recall', 'spell') AND passed AND rounds = 0;
