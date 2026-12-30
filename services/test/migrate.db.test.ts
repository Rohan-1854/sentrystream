/** Needs PostgreSQL. */
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { migrate } from '../src/common/db.js';

const url = process.env.DATABASE_URL;
const folder = resolve(import.meta.dirname, '../../infra/db');

describe.skipIf(!url)('migrations', () => {
  it('runs every file once when two services start together', async () => {
    const schema = `migrate_${process.pid}_${Date.now()}`;
    const admin = new Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pools = [1, 2].map(() => new Pool({ connectionString: url, options: `-c search_path=${schema}` }));
    try {
      await Promise.all(pools.map((pool) => migrate(pool, folder)));
      const { rows } = await pools[0]!.query<{ name: string }>('SELECT name FROM migrations ORDER BY name');
      expect(rows.map((r) => r.name)).toEqual((await readdir(folder)).filter((f) => f.endsWith('.sql')).sort());
    } finally {
      await Promise.all(pools.map((pool) => pool.end()));
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });
});
