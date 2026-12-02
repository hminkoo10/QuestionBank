import { bootstrapAdmin } from '../lib/accounts.js';
import { getPool } from '../lib/db.js';

const { DATABASE_URL, QB_ADMIN_USERNAME, QB_ADMIN_NAME, QB_ADMIN_PASSWORD } = process.env;
if (![DATABASE_URL, QB_ADMIN_USERNAME, QB_ADMIN_NAME, QB_ADMIN_PASSWORD].every(Boolean)) {
  throw new Error('DATABASE_URL, QB_ADMIN_USERNAME, QB_ADMIN_NAME, and QB_ADMIN_PASSWORD are required');
}
try {
  const created = await bootstrapAdmin({
    username: QB_ADMIN_USERNAME,
    name: QB_ADMIN_NAME,
    password: QB_ADMIN_PASSWORD,
  });
  console.log(created ? 'Administrator created' : 'Administrator already exists');
} finally {
  await getPool().end();
}
