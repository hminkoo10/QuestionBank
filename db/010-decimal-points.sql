-- Assignment points and grades may carry two decimal places, such as 2.5점.
ALTER TABLE class_materials DROP CONSTRAINT class_materials_points_check;
ALTER TABLE class_materials ALTER COLUMN points TYPE numeric(7,2);
ALTER TABLE class_materials ALTER COLUMN points SET DEFAULT 100;
ALTER TABLE class_materials ADD CONSTRAINT class_materials_points_check CHECK (points BETWEEN 0.01 AND 10000);
ALTER TABLE assignment_submissions ALTER COLUMN score TYPE numeric(7,2);
