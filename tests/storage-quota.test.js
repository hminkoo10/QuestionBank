import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { getPool } from '../lib/db.js';
import { routes } from '../lib/materials.js';
import { storageQuotaError } from '../lib/storage-quota.js';

test('only known storage quota failures are mapped to application errors', () => {
  assert.equal(storageQuotaError({ code: 'P0001', constraint: 'qb_storage_global_bytes' }).status, 507);
  assert.equal(storageQuotaError({ code: 'P0001', constraint: 'qb_storage_account_bytes' }).status, 409);
  assert.equal(storageQuotaError({ code: 'P0001', constraint: 'qb_storage_account_items' }).status, 409);
  assert.equal(storageQuotaError({ code: '23505', constraint: 'qb_storage_account_items' }), null);
});

const database = process.env.TEST_DATABASE_URL;

test('storage quotas apply net committed usage, preserve existing data and limit creation across types', { skip: !database }, async () => {
  const schema = `storage_test_${randomUUID().replaceAll('-', '')}`;
  const control = new pg.Pool({ connectionString: database });
  await control.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(database);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const previousDatabase = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url.href;
  const pool = getPool();
  const migrations = new URL('../db/', import.meta.url);

  async function migrate(filename) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(await readFile(new URL(filename, migrations), 'utf8'));
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function withLimit(name, value, work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, true)', [`questionbank.storage_${name}`, String(value)]);
      await work(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function usedBytes() {
    const { rows: [result] } = await pool.query('SELECT used_bytes FROM qb_storage_capacity');
    return Number(result.used_bytes);
  }

  try {
    const quotaMigration = '029-storage-quota.sql';
    const files = (await readdir(migrations)).filter((name) => name < quotaMigration && name.endsWith('.sql')).sort();
    for (const file of files) await migrate(file);
    const { rows: [{ id: ownerId }] } = await pool.query(
      "INSERT INTO users (username, name, role, password_hash, status) VALUES ('teacher','선생님','admin','unused','active') RETURNING id",
    );
    const { rows: [{ id: classId }] } = await pool.query("INSERT INTO classes (name) VALUES ('수업') RETURNING id");
    const materialId = randomUUID();
    await pool.query(
      "INSERT INTO class_materials (id,class_id,created_by,type,title,content) VALUES ($1,$2,$3,'notice','자료','some data')",
      [materialId, classId, ownerId],
    );
    await migrate(quotaMigration);
    await migrate('030-storage-global-limit.sql');
    await migrate('036-publishers.sql');
    const { rows: [limits] } = await pool.query(`
      SELECT qb_storage_limit('questionbank.storage_global_bytes', 4294967296) AS global,
             qb_storage_limit('questionbank.storage_account_bytes', 536870912) AS account`);
    assert.equal(Number(limits.global), 10_000_000_000);
    assert.equal(Number(limits.account), 536_870_912);
    assert.equal(await usedBytes(), Buffer.byteLength('자료some data[]'));
    await withLimit('global_bytes', 1, (client) => client.query(
      "UPDATE class_materials SET content='same size' WHERE id=$1", [materialId],
    ));
    await withLimit('global_bytes', 1, (client) => client.query(
      "UPDATE class_materials SET content='shorter' WHERE id=$1", [materialId],
    ));
    const rejected = withLimit('global_bytes', 1, (client) => client.query(
      "UPDATE class_materials SET content='longer again' WHERE id=$1", [materialId],
    ));
    await assert.rejects(rejected, { constraint: 'qb_storage_global_bytes' });

    const oneAdditionalItem = await usedBytes() + 25;
    const [first, second] = await Promise.all([pool.connect(), pool.connect()]);
    try {
      for (const client of [first, second]) {
        await client.query('BEGIN');
        await client.query("SELECT set_config('questionbank.storage_global_bytes', $1, true)", [String(oneAdditionalItem)]);
        await client.query(
          "INSERT INTO class_materials (id,class_id,created_by,type,title) VALUES ($1,$2,$3,'notice','twenty-character-row')",
          [randomUUID(), classId, ownerId],
        );
      }
      const committed = await Promise.allSettled([first.query('COMMIT'), second.query('COMMIT')]);
      assert.equal(committed.filter((item) => item.status === 'fulfilled').length, 1);
      assert.equal(committed.find((item) => item.status === 'rejected').reason.constraint, 'qb_storage_global_bytes');
    } finally {
      first.release();
      second.release();
    }
    assert.ok(await usedBytes() <= oneAdditionalItem);

    const examId = randomUUID();
    await withLimit('account_items', 3, (client) => client.query(
      "INSERT INTO exams (id,class_id,author_id,draft) VALUES ($1,$2,$3,'{}')", [examId, classId, ownerId],
    ));
    await assert.rejects(withLimit('account_items', 3, (client) => client.query(
      "INSERT INTO class_materials (id,class_id,created_by,type,title) VALUES ($1,$2,$3,'notice','계정 한도')",
      [randomUUID(), classId, ownerId],
    )), { constraint: 'qb_storage_account_items' });
    await assert.rejects(withLimit('account_bytes', 1, (client) => client.query(
      "UPDATE exams SET draft = '{\"title\":\"longer\"}' WHERE id = $1", [examId],
    )), { constraint: 'qb_storage_account_bytes' });

    const oldDoc = randomUUID();
    const newDoc = randomUUID();
    const insertDoc = (client, id, size) => client.query(
      "INSERT INTO exam_documents (id,exam_id,kind,file_name,size,pdf) VALUES ($1,$2,'question','paper.pdf',$3,$4)",
      [id, examId, size, Buffer.alloc(size)],
    );
    await insertDoc(pool, oldDoc, 64);
    const atCap = await usedBytes();
    await withLimit('global_bytes', atCap, async (client) => {
      await insertDoc(client, newDoc, 48);
      await client.query('DELETE FROM exam_documents WHERE id=$1', [oldDoc]);
    });
    assert.equal(await usedBytes(), atCap - 16);

    await pool.query(
      "INSERT INTO auth_rate_limits (scope,attempts,expires_at) VALUES ($1,29,now() + interval '5 minutes')",
      [`storage-write:${ownerId}`],
    );
    const create = () => routes({
      user: { id: ownerId, role: 'admin' },
      request: new Request(`https://qbank.test/api/classes/${classId}/materials`, {
        method: 'POST', body: JSON.stringify({ type: 'notice', title: '작성 한도' }),
      }),
    }, ['classes', classId, 'materials']);
    assert.equal((await create()).status, 201);
    await assert.rejects(create, { status: 429 });

    await withLimit('global_bytes', 1, (client) => client.query('DELETE FROM classes WHERE id=$1', [classId]));
    assert.equal(await usedBytes(), 0);
    assert.equal((await pool.query('SELECT * FROM qb_storage_accounts')).rowCount, 0);
    assert.equal((await pool.query('SELECT * FROM qb_storage_entries')).rowCount, 0);
    assert.equal((await pool.query('SELECT * FROM qb_storage_deltas')).rowCount, 0);
  } finally {
    await pool.end();
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
    if (previousDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabase;
  }
});
