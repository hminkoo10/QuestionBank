CREATE TABLE card_live_rooms (
  id uuid PRIMARY KEY,
  material_id uuid NOT NULL REFERENCES class_materials(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  phase text NOT NULL DEFAULT 'lobby' CHECK (phase IN ('lobby', 'question', 'reveal', 'ended')),
  seconds_per_question integer NOT NULL CHECK (seconds_per_question BETWEEN 5 AND 120),
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) BETWEEN 1 AND 50),
  question_index integer NOT NULL DEFAULT -1,
  opened_at timestamptz,
  closes_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (question_index >= -1 AND question_index < jsonb_array_length(questions))
);

CREATE UNIQUE INDEX card_live_one_open_room_idx ON card_live_rooms (material_id) WHERE phase <> 'ended';
CREATE INDEX card_live_latest_room_idx ON card_live_rooms (material_id, created_at DESC, id);

CREATE TABLE card_live_cards (
  room_id uuid NOT NULL REFERENCES card_live_rooms(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  front text NOT NULL,
  back text NOT NULL,
  front_image text,
  back_image text,
  PRIMARY KEY (room_id, id)
);

CREATE TABLE card_live_participants (
  room_id uuid NOT NULL REFERENCES card_live_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE card_live_answers (
  room_id uuid NOT NULL,
  question_index integer NOT NULL CHECK (question_index BETWEEN 0 AND 49),
  user_id uuid NOT NULL,
  choice_id uuid NOT NULL,
  correct boolean NOT NULL,
  points integer NOT NULL CHECK (points BETWEEN 0 AND 200),
  answered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (room_id, question_index, user_id),
  FOREIGN KEY (room_id, user_id) REFERENCES card_live_participants(room_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (room_id, choice_id) REFERENCES card_live_cards(room_id, id) ON DELETE CASCADE
);

CREATE INDEX card_live_answer_participant_idx ON card_live_answers (room_id, user_id, question_index);
