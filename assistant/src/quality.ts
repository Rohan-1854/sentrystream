/**
 * Asks the real models questions with known answers, on made-up alerts in a temporary schema.
 *   node dist/quality.js ../docs/assistant.json
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { ask } from './answer.js';
import { loadEmbedder, loadWriter } from './models.js';
import { indexNew } from './search.js';

const url = process.env.DATABASE_URL!;
const schema = `quality_${Date.now()}`;
const admin = new Pool({ connectionString: url });
await admin.query(`CREATE SCHEMA ${schema}`);
const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });

// zone, camera, object, level, signal, hours ago, how many
const ALERTS = [
  ['Main gate', 'kerala-road', 'person', 'serious', 'loitering', 3, 7], ['Main gate', 'kerala-road', 'car', 'minor', 'approaching', 5, 4],
  ['Fuel depot', 'punjab-road', 'truck', 'serious', 'entered', 2, 3], ['Fuel depot', 'punjab-road', 'person', 'check', 'group', 8, 2],
  ['Parking', 'town-road', 'bus', 'check', 'entered', 12, 1], ['Parking', 'town-road', 'auto', 'minor', 'approaching', 20, 6],
] as const;
// question, what a right answer must contain, camera
const QUESTIONS: [string, RegExp, string?][] = [
  ['How many alerts were there in total?', /\b(23|twenty[- ]three)\b/i],
  ['How many serious alerts were there?', /\b(10|ten)\b/i],
  ['Which zone had the most alerts?', /main gate/i],
  ['Did any truck enter a zone? Which one?', /fuel depot/i],
  ['Was a bus seen, and where?', /parking/i],
  ['Where did people stay too long?', /main gate/i],
  ['Which camera saw a group of people?', /punjab/i],
  ['How many alerts are not acknowledged?', /\b(23|twenty[- ]three)\b/i],
  ['Was there a fire?', /do(es)? not show|no\b.*fire/i],
  // Added later. The busiest and quietest zone were then given as facts, because the model compared numbers wrongly.
  ['Which zone had the most serious alerts?', /main gate(?!.*\b(1|one) alert)/is],
  ['How many serious alerts were at the fuel depot?', /\b(3|three)\b/i],
  ['How many cars were there?', /\b(4|four)\b/i],
  ['Which zone was the quietest?', /fuel depot/i],
  ['Did anything happen at the fuel depot?', /^yes/i],
  ['What did the autos do?', /mov|approach/i],
  ['Were there any motorcycles?', /do(es)? not show|\bno\b/i],
  ['How many alerts were there on this camera?', /\b(7|seven)\b/i, 'town-road'],
];

try {
  const folder = resolve(import.meta.dirname, '../../infra/db');
  for (const f of (await readdir(folder)).sort()) await pool.query(await readFile(resolve(folder, f), 'utf8'));
  let n = 0;
  for (const [zone, stream, cls, level, signal, hours, count] of ALERTS) {
    await pool.query(`INSERT INTO zones (stream, name, polygon) VALUES ($1, $2, '[[0,0],[1,0],[1,1]]') ON CONFLICT DO NOTHING`, [stream, zone]);
    for (let i = 0; i < count; i++) {
      await pool.query(`INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon, created_at)
        SELECT $1, stream, id, $2, $4, 60, $5, $6, 1, 2, 0, 0, now() - make_interval(hours => $7, mins => $2) FROM zones WHERE name = $3`,
        [`q${++n}`, i, zone, cls, level, JSON.stringify([signal]), hours]);
    }
  }
  const embed = await loadEmbedder();
  while (await indexNew(pool, embed));
  const write = await loadWriter();
  const results = [];
  for (const [question, expected, stream] of QUESTIONS) {
    const started = performance.now();
    const { answer } = await ask(pool, embed, write, question, { hours: 24, stream });
    results.push({ question, answer, right: expected.test(answer), seconds: +((performance.now() - started) / 1000).toFixed(1) });
    console.log(results.at(-1));
  }
  const report = { right: results.filter((r) => r.right).length, of: results.length, results };
  console.log(`${report.right} of ${report.of} right, ${process.memoryUsage().rss / 1e6 | 0} MB`);
  if (process.argv[2]) await writeFile(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
}
process.exit(0);
