-- 라이브 퀴즈 자동 진행: a question shows its answer once everyone has answered or its time is up,
-- and with auto_advance the next question opens reveal_seconds after that. A reveal the teacher
-- pressed is kept in revealed_at, so the countdown to the next question starts from that press.
ALTER TABLE card_live_rooms
  ADD COLUMN auto_advance boolean NOT NULL DEFAULT false,
  ADD COLUMN reveal_seconds integer NOT NULL DEFAULT 5 CHECK (reveal_seconds BETWEEN 3 AND 30),
  ADD COLUMN revealed_at timestamptz;

-- 내 클래스 shows the rooms that are open now; ended rooms are most of the table.
CREATE INDEX card_live_rooms_open_idx ON card_live_rooms (material_id, created_at) WHERE phase <> 'ended';
