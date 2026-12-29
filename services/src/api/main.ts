import 'reflect-metadata';
import { resolve } from 'node:path';
import { createPool, migrate } from '../common/db.js';
import { createApi } from './app.js';
import { AuthService } from './auth.js';

const pool = createPool();
await migrate(pool, process.env.MIGRATIONS_DIR ?? resolve(import.meta.dirname, '../../../infra/db'));
const app = await createApi(pool);
const auth = app.get(AuthService);
// First start only: accounts that already exist are left alone.
if (process.env.ADMIN_PASSWORD) await auth.createUser('admin', process.env.ADMIN_PASSWORD, 'admin');
if (process.env.OPERATOR_PASSWORD) await auth.createUser('operator', process.env.OPERATOR_PASSWORD, 'operator');
// The side lane in the town-road clip, so a new installation has alerts to show. If an admin removes it, it stays removed.
if (process.env.DEMO_ZONE) {
  await pool.query(`INSERT INTO zones (stream, name, polygon) VALUES ('town-road', 'Side lane', '[[0.5,0.58],[0.6,0.58],[0.59,0.8],[0.49,0.8]]') ON CONFLICT DO NOTHING`);
}
await app.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1');
