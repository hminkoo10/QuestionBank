-- Track logical bytes before database compression. Existing rows may already be above the
-- configured limits: backfill the actual usage, then allow equal-size changes and reductions.
LOCK TABLE class_materials, material_files, exams, exam_versions, exam_documents,
  card_live_rooms, card_live_cards, exam_attempts, exam_attempt_notes, assignment_submissions
  IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE qb_storage_capacity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  used_bytes bigint NOT NULL CHECK (used_bytes >= 0)
);

CREATE TABLE qb_storage_accounts (
  user_id uuid PRIMARY KEY,
  used_bytes bigint NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  item_count bigint NOT NULL DEFAULT 0 CHECK (item_count >= 0)
);

CREATE TABLE qb_storage_entries (
  category text NOT NULL,
  object_id text NOT NULL,
  user_id uuid,
  used_bytes bigint NOT NULL CHECK (used_bytes >= 0),
  item_count integer NOT NULL CHECK (item_count IN (0, 1)),
  PRIMARY KEY (category, object_id)
);

-- These tables only hold changes in the current transaction. The deferred trigger settles the
-- net change once, after all content writes (including PDF replacement and cascade removal).
CREATE TABLE qb_storage_transactions (
  transaction_id bigint PRIMARY KEY
);

CREATE TABLE qb_storage_deltas (
  transaction_id bigint NOT NULL REFERENCES qb_storage_transactions(transaction_id) ON DELETE CASCADE,
  user_id uuid,
  bytes_delta bigint NOT NULL,
  items_delta bigint NOT NULL,
  UNIQUE NULLS NOT DISTINCT (transaction_id, user_id)
);

CREATE FUNCTION qb_storage_limit(setting text, fallback bigint) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN current_setting(setting, true) ~ '^[0-9]{1,18}$'
    THEN current_setting(setting, true)::bigint ELSE fallback END
$$;

CREATE FUNCTION qb_settle_storage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  change record;
  total_bytes bigint;
  global_limit bigint := qb_storage_limit('questionbank.storage_global_bytes', 4294967296);
  account_limit bigint := qb_storage_limit('questionbank.storage_account_bytes', 536870912);
  item_limit bigint := qb_storage_limit('questionbank.storage_account_items', 250);
BEGIN
  SELECT COALESCE(SUM(bytes_delta), 0) INTO total_bytes
    FROM qb_storage_deltas WHERE transaction_id = NEW.transaction_id;
  IF total_bytes <> 0 THEN
    UPDATE qb_storage_capacity SET used_bytes = used_bytes + total_bytes
      WHERE singleton AND (total_bytes <= 0 OR used_bytes + total_bytes <= global_limit);
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', CONSTRAINT = 'qb_storage_global_bytes',
        MESSAGE = 'QuestionBank global storage limit exceeded';
    END IF;
  END IF;

  FOR change IN
    SELECT user_id, bytes_delta, items_delta
    FROM qb_storage_deltas
    WHERE transaction_id = NEW.transaction_id AND user_id IS NOT NULL
      AND (bytes_delta <> 0 OR items_delta <> 0)
    ORDER BY user_id
  LOOP
    INSERT INTO qb_storage_accounts (user_id) VALUES (change.user_id) ON CONFLICT DO NOTHING;
    UPDATE qb_storage_accounts SET used_bytes = used_bytes + change.bytes_delta,
      item_count = item_count + change.items_delta
      WHERE user_id = change.user_id
        AND (change.bytes_delta <= 0 OR used_bytes + change.bytes_delta <= account_limit)
        AND (change.items_delta <= 0 OR item_count + change.items_delta <= item_limit);
    IF NOT FOUND THEN
      IF change.items_delta > 0 AND EXISTS (
        SELECT 1 FROM qb_storage_accounts
        WHERE user_id = change.user_id AND item_count + change.items_delta > item_limit
      ) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', CONSTRAINT = 'qb_storage_account_items',
          MESSAGE = 'QuestionBank account material count exceeded';
      END IF;
      RAISE EXCEPTION USING ERRCODE = 'P0001', CONSTRAINT = 'qb_storage_account_bytes',
        MESSAGE = 'QuestionBank account storage limit exceeded';
    END IF;
    DELETE FROM qb_storage_accounts WHERE user_id = change.user_id AND used_bytes = 0 AND item_count = 0;
  END LOOP;

  DELETE FROM qb_storage_transactions WHERE transaction_id = NEW.transaction_id;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER qb_settle_storage_transaction
  AFTER INSERT ON qb_storage_transactions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION qb_settle_storage();

CREATE FUNCTION qb_stage_storage(owner_id uuid, bytes_change bigint, items_change bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE transaction_key bigint := txid_current();
BEGIN
  IF bytes_change = 0 AND items_change = 0 THEN RETURN; END IF;
  INSERT INTO qb_storage_transactions VALUES (transaction_key) ON CONFLICT DO NOTHING;
  INSERT INTO qb_storage_deltas VALUES (transaction_key, owner_id, bytes_change, items_change)
  ON CONFLICT (transaction_id, user_id) DO UPDATE SET
    bytes_delta = qb_storage_deltas.bytes_delta + EXCLUDED.bytes_delta,
    items_delta = qb_storage_deltas.items_delta + EXCLUDED.items_delta;
END
$$;

CREATE FUNCTION qb_change_storage(category_name text, object_key text, owner_id uuid, bytes bigint, items integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE previous qb_storage_entries%ROWTYPE;
BEGIN
  SELECT * INTO previous FROM qb_storage_entries WHERE category = category_name AND object_id = object_key;
  IF bytes IS NULL THEN
    IF previous.object_id IS NOT NULL THEN
      PERFORM qb_stage_storage(previous.user_id, -previous.used_bytes, -previous.item_count);
      DELETE FROM qb_storage_entries WHERE category = category_name AND object_id = object_key;
    END IF;
    RETURN;
  END IF;

  IF previous.object_id IS NOT NULL AND previous.user_id IS NOT DISTINCT FROM owner_id THEN
    IF previous.used_bytes = bytes AND previous.item_count = items THEN RETURN; END IF;
    PERFORM qb_stage_storage(owner_id, bytes - previous.used_bytes, items - previous.item_count);
  ELSE
    IF previous.object_id IS NOT NULL THEN
      PERFORM qb_stage_storage(previous.user_id, -previous.used_bytes, -previous.item_count);
    END IF;
    PERFORM qb_stage_storage(owner_id, bytes, items);
  END IF;

  INSERT INTO qb_storage_entries VALUES (category_name, object_key, owner_id, bytes, items)
    ON CONFLICT (category, object_id) DO UPDATE SET
      user_id = EXCLUDED.user_id, used_bytes = EXCLUDED.used_bytes, item_count = EXCLUDED.item_count;
END
$$;

CREATE FUNCTION qb_text_bytes(VARIADIC fields text[]) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(SUM(octet_length(field)), 0) FROM unnest(fields) AS field
$$;

CREATE FUNCTION qb_meter_storage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  item record;
  object_key text;
  owner_id uuid;
  bytes bigint;
  items integer := 0;
  deleting boolean := TG_OP = 'DELETE';
BEGIN
  IF deleting THEN item := OLD; ELSE item := NEW; END IF;
  CASE TG_TABLE_NAME
    WHEN 'class_materials' THEN
      object_key := item.id::text;
      IF NOT deleting THEN
        owner_id := item.created_by;
        items := 1;
        bytes := qb_text_bytes(item.title, item.description, item.content, item.url, item.cards::text, item.study_goal::text);
      END IF;
    WHEN 'material_files' THEN
      object_key := item.material_id::text;
      IF NOT deleting THEN
        SELECT created_by INTO owner_id FROM class_materials WHERE id = item.material_id;
        bytes := octet_length(item.body)::bigint + octet_length(item.name);
      END IF;
    WHEN 'exams' THEN
      object_key := item.id::text;
      IF NOT deleting THEN
        owner_id := item.author_id;
        items := 1;
        bytes := octet_length(item.draft::text);
      END IF;
    WHEN 'exam_versions' THEN
      object_key := item.exam_id::text || ':' || item.version;
      IF NOT deleting THEN
        SELECT author_id INTO owner_id FROM exams WHERE id = item.exam_id;
        bytes := octet_length(item.content::text);
      END IF;
    WHEN 'exam_documents' THEN
      object_key := item.id::text;
      IF NOT deleting THEN
        SELECT author_id INTO owner_id FROM exams WHERE id = item.exam_id;
        bytes := item.size::bigint + octet_length(item.file_name);
      END IF;
    WHEN 'card_live_rooms' THEN
      object_key := item.id::text;
      IF NOT deleting THEN
        owner_id := item.created_by;
        bytes := octet_length(item.questions::text);
      END IF;
    WHEN 'card_live_cards' THEN
      object_key := item.room_id::text || ':' || item.id;
      IF NOT deleting THEN
        SELECT created_by INTO owner_id FROM card_live_rooms WHERE id = item.room_id;
        bytes := qb_text_bytes(item.front, item.back, item.front_image, item.back_image);
      END IF;
    WHEN 'exam_attempts' THEN
      object_key := item.id::text;
      IF NOT deleting THEN
        owner_id := item.user_id;
        bytes := qb_text_bytes(item.layout::text, item.answers::text, item.grades::text, item.checked::text);
      END IF;
    WHEN 'exam_attempt_notes' THEN
      object_key := item.attempt_id::text;
      IF NOT deleting THEN
        SELECT user_id INTO owner_id FROM exam_attempts WHERE id = item.attempt_id;
        bytes := qb_text_bytes(item.notes::text, item.flags::text);
      END IF;
    WHEN 'assignment_submissions' THEN
      object_key := item.material_id::text || ':' || item.student_id;
      IF NOT deleting THEN
        owner_id := item.student_id;
        bytes := qb_text_bytes(item.content, item.feedback);
      END IF;
  END CASE;
  PERFORM qb_change_storage(TG_TABLE_NAME, object_key, owner_id, bytes, items);
  RETURN NULL;
END
$$;

INSERT INTO qb_storage_entries (category, object_id, user_id, used_bytes, item_count)
  SELECT 'class_materials', id::text, created_by, qb_text_bytes(title, description, content, url, cards::text, study_goal::text), 1 FROM class_materials
  UNION ALL
  SELECT 'material_files', f.material_id::text, m.created_by, octet_length(f.body)::bigint + octet_length(f.name), 0
    FROM material_files f JOIN class_materials m ON m.id = f.material_id
  UNION ALL
  SELECT 'exams', id::text, author_id, octet_length(draft::text), 1 FROM exams
  UNION ALL
  SELECT 'exam_versions', v.exam_id::text || ':' || v.version, e.author_id, octet_length(v.content::text), 0
    FROM exam_versions v JOIN exams e ON e.id = v.exam_id
  UNION ALL
  SELECT 'exam_documents', d.id::text, e.author_id, d.size::bigint + octet_length(d.file_name), 0
    FROM exam_documents d JOIN exams e ON e.id = d.exam_id
  UNION ALL
  SELECT 'card_live_rooms', id::text, created_by, octet_length(questions::text), 0 FROM card_live_rooms
  UNION ALL
  SELECT 'card_live_cards', c.room_id::text || ':' || c.id, r.created_by, qb_text_bytes(c.front, c.back, c.front_image, c.back_image), 0
    FROM card_live_cards c JOIN card_live_rooms r ON r.id = c.room_id
  UNION ALL
  SELECT 'exam_attempts', id::text, user_id, qb_text_bytes(layout::text, answers::text, grades::text, checked::text), 0 FROM exam_attempts
  UNION ALL
  SELECT 'exam_attempt_notes', n.attempt_id::text, a.user_id, qb_text_bytes(n.notes::text, n.flags::text), 0
    FROM exam_attempt_notes n JOIN exam_attempts a ON a.id = n.attempt_id
  UNION ALL
  SELECT 'assignment_submissions', material_id::text || ':' || student_id, student_id, qb_text_bytes(content, feedback), 0 FROM assignment_submissions;

INSERT INTO qb_storage_capacity (used_bytes)
  SELECT COALESCE(SUM(used_bytes), 0) FROM qb_storage_entries;
INSERT INTO qb_storage_accounts (user_id, used_bytes, item_count)
  SELECT user_id, SUM(used_bytes), SUM(item_count) FROM qb_storage_entries
  WHERE user_id IS NOT NULL GROUP BY user_id;

CREATE TRIGGER qb_meter_materials AFTER INSERT OR DELETE OR UPDATE OF
  created_by, title, description, content, url, cards, study_goal ON class_materials
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_material_files AFTER INSERT OR DELETE OR UPDATE OF name, body ON material_files
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_exams AFTER INSERT OR DELETE OR UPDATE OF author_id, draft ON exams
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_exam_versions AFTER INSERT OR DELETE OR UPDATE OF content ON exam_versions
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_exam_documents AFTER INSERT OR DELETE OR UPDATE OF file_name, size, pdf ON exam_documents
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_live_rooms AFTER INSERT OR DELETE OR UPDATE OF created_by, questions ON card_live_rooms
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_live_cards AFTER INSERT OR DELETE OR UPDATE OF front, back, front_image, back_image ON card_live_cards
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_attempts AFTER INSERT OR DELETE OR UPDATE OF layout, answers, grades, checked ON exam_attempts
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_attempt_notes AFTER INSERT OR DELETE OR UPDATE OF notes, flags ON exam_attempt_notes
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
CREATE TRIGGER qb_meter_submissions AFTER INSERT OR DELETE OR UPDATE OF content, feedback ON assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION qb_meter_storage();
