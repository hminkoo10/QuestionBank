import { randomInt } from 'node:crypto';
import { HttpError, query } from './db.js';

export async function spendRate(connection, scope, limit, windowSeconds) {
  const { rows } = await connection.query(
    `INSERT INTO auth_rate_limits (scope, attempts, expires_at)
      VALUES ($1, 1, now() + make_interval(secs => $2))
      ON CONFLICT (scope) DO UPDATE
      SET attempts = CASE WHEN auth_rate_limits.expires_at <= now() THEN 1 ELSE auth_rate_limits.attempts + 1 END,
          expires_at = CASE WHEN auth_rate_limits.expires_at <= now() THEN EXCLUDED.expires_at ELSE auth_rate_limits.expires_at END
      WHERE auth_rate_limits.expires_at <= now() OR auth_rate_limits.attempts < $3
      RETURNING attempts`,
    [scope, windowSeconds, limit],
  );
  return rows.length > 0 && rows[0].attempts <= limit;
}

export async function rateLimit(scope, limit, windowSeconds) {
  const allowed = await spendRate({ query }, scope, limit, windowSeconds);
  if (randomInt(100) === 0) {
    await query('DELETE FROM auth_rate_limits WHERE expires_at <= now()');
    await query('DELETE FROM sessions WHERE expires_at <= now()');
  }
  if (!allowed) throw new HttpError(429, '요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.');
}
