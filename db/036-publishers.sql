-- 게시한 선생님: who last published each exam and material, shown to the class beside it.
ALTER TABLE exams ADD COLUMN published_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE class_materials ADD COLUMN published_by uuid REFERENCES users(id) ON DELETE SET NULL;

-- What is up already: a material's latest publishing in its history, or else whoever made it; an
-- exam keeps no such history, so its author.
UPDATE class_materials m SET published_by = COALESCE((
  SELECT e.actor_id FROM class_material_events e
   WHERE e.material_id = m.id AND e.action = 'publish' AND e.actor_id IS NOT NULL
   ORDER BY e.created_at DESC, e.id DESC LIMIT 1
), m.created_by) WHERE m.published;
UPDATE exams SET published_by = author_id WHERE published_at IS NOT NULL;
