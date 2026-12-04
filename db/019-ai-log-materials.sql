-- The AI helper also answers about a class's study materials (cards, passages, PDFs and so on).
-- An entry about one keeps the material and its kind, and exam_title holds the material's title.
ALTER TABLE ai_log ADD COLUMN material_id uuid REFERENCES class_materials(id) ON DELETE SET NULL;
ALTER TABLE ai_log ADD COLUMN material_type text NOT NULL DEFAULT '';
