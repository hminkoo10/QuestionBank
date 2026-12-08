-- 최근 접속: when each account last used the app, so the admin's account list can put the
-- people using it now first. Signed-in requests stamp it at most every few minutes.
ALTER TABLE users ADD COLUMN last_seen_at timestamptz;

-- Until now only sign-ins left a trace: a session is made 14 days before it expires.
UPDATE users u SET last_seen_at = s.signed_in
  FROM (SELECT user_id, max(expires_at) - interval '14 days' AS signed_in FROM sessions GROUP BY user_id) s
 WHERE s.user_id = u.id;
