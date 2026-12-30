import 'reflect-metadata';
import { resolve } from 'node:path';
import { createPool, migrate } from '../common/db.js';
import { createApi } from './app.js';
import { AuthService } from './auth.js';
import { StreamsController } from './media.js';

const pool = createPool();
await migrate(pool, process.env.MIGRATIONS_DIR ?? resolve(import.meta.dirname, '../../../infra/db'));
const app = await createApi(pool);
const auth = app.get(AuthService);
// First start only: accounts that already exist are left alone.
if (process.env.ADMIN_PASSWORD) await auth.createUser('admin', process.env.ADMIN_PASSWORD, 'admin');
if (process.env.OPERATOR_PASSWORD) await auth.createUser('operator', process.env.OPERATOR_PASSWORD, 'operator');
// Zones for the demo clips, so a new installation has alerts to show. If an admin removes one, it stays removed.
if (process.env.DEMO_ZONE) {
  const cameras = await app.get(StreamsController).list();
  for (const [stream, name, polygon] of [
    ['demo-gate', 'Gate', [[0.39, 0.57], [0.65, 0.57], [0.65, 0.81], [0.39, 0.81]]],
    ['demo-road', 'Side lane', [[0.46, 0.61], [0.58, 0.61], [0.58, 0.89], [0.46, 0.89]]],
    ['town-road', 'Side lane', [[0.5, 0.58], [0.6, 0.58], [0.59, 0.8], [0.49, 0.8]]],
  ] as const) {
    if (cameras.includes(stream)) {
      await pool.query('INSERT INTO zones (stream, name, polygon) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [stream, name, JSON.stringify(polygon)]);
    }
  }
}
await app.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1');
