import pg from 'pg';

let pool;

// NUMERIC columns (assignment points and grades, e.g. 2.5) come back as numbers, not strings.
pg.types.setTypeParser(1700, value => Number(value));

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
    pool.on('error', error => console.error('PostgreSQL idle connection closed', error.code ?? 'unknown'));
  }
  return pool;
}

export function query(text, params) {
  return getPool().query(text, params);
}

export async function transaction(work) {
  const client = await getPool().connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(value, status = 200, options = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
  return Response.json(value, { status, headers });
}

// `optional`: a request may come without a body (a browser POST with nothing to send still has an
// empty one in Next.js); that reads as null.
export async function readJson(request, { maxBytes = 1024 * 1024, optional = false } = {}) {
  if (Number(request.headers.get('content-length')) > maxBytes) {
    throw new HttpError(413, '요청이 너무 큽니다.');
  }
  const reader = request.body?.getReader();
  if (!reader) {
    if (optional) return null;
    throw new HttpError(400, '요청 내용을 입력해 주세요.');
  }
  const buffers = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, '요청이 너무 큽니다.');
    }
    buffers.push(value);
  }
  if (optional && size === 0) return null;
  let value;
  try {
    value = JSON.parse(Buffer.concat(buffers).toString('utf8'));
  } catch {
    throw new HttpError(400, '요청 형식을 확인해 주세요.');
  }
  return value;
}
