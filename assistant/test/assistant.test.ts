/** The database tests need PostgreSQL. The models are replaced by simple stand-ins. */
import { readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkCitations } from '../src/answer.js';
import { closest, type Embed, facts, indexNew } from '../src/search.js';
import { createAssistant } from '../src/server.js';

/** Counts a few words, so texts that share them are close. */
const WORDS = ['person', 'truck', 'gate', 'depot', 'stayed', 'serious'];
const embed: Embed = async (texts) => texts.map((t) => {
  const v = Array.from({ length: 384 }, (_, i) => (i < WORDS.length && t.toLowerCase().includes(WORDS[i]!) ? 1 : 0.01));
  const size = Math.hypot(...v);
  return v.map((x) => x / size);
});

it('drops references to alerts the model was not given', () => {
  const sources = [{ id: 1, text: 'a' }, { id: 2, text: 'b' }];
  expect(checkCitations('A person entered [2]. A truck left [99]. Both [1, 77].', sources))
    .toEqual({ text: 'A person entered [2]. A truck left. Both [1].', used: [sources[1], sources[0]] });
});

describe.skipIf(!process.env.DATABASE_URL)('with a database', () => {
  let admin: Pool; let pool: Pool; let schema: string;
  beforeAll(async () => {
    schema = `test_${process.pid}_${Date.now()}`;
    admin = new Pool({ connectionString: process.env.DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}` });
    const folder = resolve(import.meta.dirname, '../../infra/db');
    for (const f of (await readdir(folder)).sort()) await pool.query(await readFile(resolve(folder, f), 'utf8'));
    await pool.query(`INSERT INTO zones (stream, name, polygon) VALUES ('cam-1', 'gate', '[[0,0],[1,0],[1,1]]'), ('cam-2', 'depot', '[[0,0],[1,0],[1,1]]')`);
    const add = (n: number, zone: number, cls: string, level: string, signal: string, hoursAgo: number) => pool.query(
      `INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon, created_at)
       SELECT $1, stream, id, 1, $3, 50, $4, $5, 1, 2, 0, 0, now() - make_interval(hours => $6) FROM zones WHERE id = $2`,
      [`k${n}`, zone, cls, level, JSON.stringify([signal]), hoursAgo]);
    await add(1, 1, 'person', 'serious', 'loitering', 1);
    await add(2, 2, 'truck', 'check', 'entered', 2);
    await add(3, 2, 'truck', 'minor', 'approaching', 100);
  });
  afterAll(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

  it('indexes each incident once', async () => {
    expect(await indexNew(pool, embed, 2)).toBe(2);
    expect(await indexNew(pool, embed, 2)).toBe(1);
    expect(await indexNew(pool, embed, 2)).toBe(0);
  });

  it('finds by meaning, and only inside the chosen time and camera', async () => {
    expect((await closest(pool, embed, 'which truck was at the depot', { hours: 24 }))[0]!.id).toBe(2);
    expect((await closest(pool, embed, 'truck depot', { hours: 200 })).map((s) => s.id).sort()).toEqual([1, 2, 3]);
    expect((await closest(pool, embed, 'truck depot', { hours: 24, stream: 'cam-1' })).map((s) => s.id)).toEqual([1]);
  });

  it('puts alerts named in the question first', async () => {
    const same: Embed = async (texts) => texts.map(() => Array.from({ length: 384 }, () => 0.05)); // meaning alone cannot decide
    expect((await closest(pool, same, 'Show SERIOUS alerts', { hours: 200 }))[0]!.id).toBe(1);
    await pool.query("INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon) SELECT 'copy' || g, stream, zone_id, 1, class, 50, level, signals, 1, 2, 0, 0 FROM incidents, generate_series(1, 5) g WHERE key = 'k1'");
    await indexNew(pool, embed);
    expect(new Set((await closest(pool, same, 'anything', { hours: 200 }, 3)).map((s) => s.text.split(': ')[1])).size).toBe(3);
    await pool.query("DELETE FROM incidents WHERE key LIKE 'copy%'");
    expect((await closest(pool, same, 'any truck at the depot with a minor level?', { hours: 200 }))[0]!.id).toBe(3);
  });

  it('counts exactly', async () => {
    expect(await facts(pool, { hours: 24 })).toMatchObject({ total: 2, open: 2, byLevel: { serious: 1, check: 1 }, byClass: { person: 1, truck: 1 }, mostSerious: { zone: 'gate', serious: 1 } });
  });

  it('answers over HTTP, one question at a time, and turns away a crowd', async () => {
    let running = 0; let most = 0; let given = '';
    const server = createAssistant(pool, embed, async (_, prompt) => {
      given = prompt; most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 40));
      running--;
      return 'A person stayed at the gate [1].';
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ask`;
    const post = (body: unknown) => fetch(url, { method: 'POST', body: JSON.stringify(body) });
    const replies = await Promise.all([1, 2, 3, 4, 5].map(() => post({ question: 'who stayed at the gate?' })));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 200, 200, 503, 503]);
    expect(await replies.find((r) => r.ok)!.json()).toMatchObject({ answer: 'A person stayed at the gate [1].', sources: [{ id: 1 }], facts: { total: 2 } });
    expect(most).toBe(1);
    expect(given).toContain('Total alerts: 2');
    expect((await post({ question: '' })).status).toBe(400);
    expect(await (await post({ question: 'anything there?', stream: 'none' })).json()).toMatchObject({ answer: 'There are no alerts in this period.' });
    server.close();
  });
});
