/**
 * Kills the events service again and again while messages flow, then compares the
 * incidents with those from an uninterrupted run of the same messages.
 *
 *   npm run build && node scripts/crash-check.mjs      (needs DATABASE_URL and Kafka)
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Kafka, logLevel } from 'kafkajs';
import { Pool } from 'pg';

const FRAMES = 6000;
const PEOPLE = 12;
const KILLS = 4;
const id = Date.now().toString(36);
const calm = `calm-${id}`;
const crash = `crash-${id}`;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const kafka = new Kafka({ clientId: 'crash-check', brokers: ['localhost:9094'], logLevel: logLevel.ERROR });
const producer = kafka.producer();
const POLYGON = [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]];

const frame = (stream, n) => ({
  stream, run: 'r', frame: n, videoTime: n / 25, sentAt: Date.now(),
  tracks: Array.from({ length: PEOPLE }, (_, i) => {
    const x = ((n * 0.0004 * (1 + i / 6) + i / PEOPLE) % 1.2) - 0.1;
    const y = 0.35 + (i % 4) * 0.07;
    return { id: 1 + i + PEOPLE * Math.floor((n * 0.0004 * (1 + i / 6) + i / PEOPLE) / 1.2), class: 'person', confidence: 0.9, box: [x - 0.01, y - 0.05, x + 0.01, y], lat: 28.6, lon: 77.2 };
  }),
});

function start() {
  const child = spawn(process.execPath, ['dist/events/main.js'], { env: { ...process.env, KAFKA_SESSION_TIMEOUT_MS: '6000', KAFKAJS_NO_PARTITIONER_WARNING: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  child.ready = new Promise((resolve) => child.stdout.on('data', (d) => String(d).includes('consuming') && resolve()));
  return child;
}
const progress = async (stream) => (await pool.query('SELECT frame FROM stream_progress WHERE stream = $1', [stream])).rows[0]?.frame ?? -1;
async function finish(stream, limit = 90_000) {
  const until = Date.now() + limit;
  while ((await progress(stream)) < FRAMES - 1) {
    if (Date.now() > until) throw new Error(`${stream} stopped at frame ${await progress(stream)}`);
    await sleep(200);
  }
  while ((await pool.query('SELECT 1 FROM outbox LIMIT 1')).rowCount) await sleep(100);
}
/** Sends every frame, with every 50th block of 10 sent twice as a restarted worker would. */
async function send(stream) {
  for (let n = 0; n < FRAMES; n += 100) {
    const block = Array.from({ length: 100 }, (_, i) => ({ key: stream, value: JSON.stringify(frame(stream, n + i)) }));
    await producer.send({ topic: 'detections', messages: n % 500 === 0 ? [...block, ...block.slice(-10)] : block });
  }
}
const incidents = async (stream) => (await pool.query(
  // The two streams have different zone ids, so compare the start frame instead of the whole key.
  `SELECT key, split_part(key, ':', 5)::int AS start_frame, track_id, score, level, signals, first_video_s, last_video_s
   FROM incidents WHERE stream = $1 ORDER BY track_id, start_frame`, [stream])).rows;

let service = start();
try {
  await service.ready;
  await producer.connect();
  for (const s of [calm, crash]) await pool.query('INSERT INTO zones (stream, name, polygon) VALUES ($1, $2, $3)', [s, 'gate', JSON.stringify(POLYGON)]);

  await producer.send({ topic: 'detections', messages: [{ key: calm, value: 'not json' }] });
  await send(calm);
  await finish(calm);

  await send(crash);
  const killedAt = [];
  for (let k = 1; k <= KILLS; k++) {
    const target = (FRAMES * k) / (KILLS + 2);
    while ((await progress(crash)) < target) await sleep(5);
    service.kill('SIGKILL');
    await new Promise((resolve) => service.once('exit', resolve));
    killedAt.push(await progress(crash));
    service = start();
  }
  await finish(crash);

  const alerts = new Set();
  const consumer = kafka.consumer({ groupId: `check-${id}` });
  await consumer.connect();
  await consumer.subscribe({ topic: 'alerts', fromBeginning: true });
  await consumer.run({ eachMessage: async ({ message }) => { const a = JSON.parse(message.value); if (a.stream === crash) alerts.add(`${a.key}|${a.score}`); } });
  await sleep(6000);
  await consumer.disconnect();

  const [a, b] = [await incidents(calm), await incidents(crash)];
  const expected = b.filter((i) => i.level !== 'minor').map((i) => `${i.key}|${i.score}`);
  const missing = expected.filter((e) => !alerts.has(e));
  const plain = (list) => list.map(({ key, ...rest }) => JSON.stringify(rest));
  const [pa, pb] = [plain(a), plain(b)];
  const same = JSON.stringify(pa) === JSON.stringify(pb);
  if (!same) console.log('only calm:', pa.filter((x) => !pb.includes(x)).slice(0, 5), 'only crash:', pb.filter((x) => !pa.includes(x)).slice(0, 5));
  const midStream = killedAt.every((f) => f < FRAMES - 1);
  console.log({ killedAtFrame: killedAt, incidentsCalm: a.length, incidentsAfterCrashes: b.length, same, alertsExpected: expected.length, alertsMissing: missing.length });
  const ok = same && a.length > 0 && expected.length > 0 && missing.length === 0 && midStream;
  console.log(ok ? 'PASS' : 'FAIL');
  process.exitCode = ok ? 0 : 1;
} finally {
  service.kill('SIGKILL');
  await producer.disconnect();
  for (const table of ['incidents', 'zones', 'stream_progress']) await pool.query(`DELETE FROM ${table} WHERE stream = ANY($1)`, [[calm, crash]]);
  await pool.end();
}
