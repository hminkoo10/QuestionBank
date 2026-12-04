-- 새 자료 알림: when a material was (last) published, and when each member last opened it.
ALTER TABLE class_materials ADD COLUMN published_at timestamptz;
UPDATE class_materials SET published_at = created_at WHERE published;

CREATE TABLE material_reads (
  material_id uuid NOT NULL REFERENCES class_materials(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, user_id)
);
CREATE INDEX material_reads_user_idx ON material_reads (user_id);
CREATE INDEX class_materials_published_idx ON class_materials (class_id, published_at DESC) WHERE published;

-- What was already posted is not news: only materials published from now on are announced.
INSERT INTO material_reads (material_id, user_id, read_at)
SELECT m.id, cm.user_id, now() FROM class_materials m JOIN class_members cm ON cm.class_id = m.class_id
 WHERE m.published AND m.created_at > now() - interval '30 days'
ON CONFLICT DO NOTHING;
