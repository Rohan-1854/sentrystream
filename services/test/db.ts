import { resolve } from 'node:path';
import { Pool } from 'pg';
import { migrate } from '../src/common/db.js';

/** A private schema for one test file, removed by `drop`. */
export async function testDatabase(url: string): Promise<{ pool: Pool; drop: () => Promise<void> }> {
  const schema = `test_${process.pid}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const admin = new Pool({ connectionString: url });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
  await migrate(pool, resolve(import.meta.dirname, '../../infra/db'));
  await migrate(pool, resolve(import.meta.dirname, '../../infra/db')); // running twice is harmless
  return {
    pool,
    drop: async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
