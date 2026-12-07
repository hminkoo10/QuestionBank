-- Teachers put a class's exams and materials in the order they want; students see that order too.
-- NULL until a teacher first sets the order: such items come first, newest first, as before.
ALTER TABLE exams ADD COLUMN position integer;
ALTER TABLE class_materials ADD COLUMN position integer;
