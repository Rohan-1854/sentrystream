/**
 * Measures how fast the events service works through detections, using made-up tracks.
 *   node dist/tools/load-test.js --streams 8 --frames 2000 --tracks 30
 * Needs Kafka, PostgreSQL and a running events service. Removes what it created afterwards.
 */
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { CompressionTypes, Kafka } from 'kafkajs';
import { createPool } from '../common/db.js';

const { values } = parseArgs({ options: {
  streams: { type: 'string', default: '8' }, frames: { type: 'string', default: '2000' }, tracks: { type: 'string', default: '30' }, out: { type: 'string' },
} });
const [streams, frames, tracks] = [values.streams, values.frames, values.tracks].map(Number) as [number, number, number];
const run = randomUUID().slice(0, 12);
const names = Array.from({ length: streams }, (_, i) => `load-${run}-${i}`);
const pool = createPool();
const producer = new Kafka({ clientId: 'load-test', brokers: (process.env.KAFKA_BROKERS ?? '127.0.0.1:9094').split(',') }).producer({ idempotent: true, maxInFlightRequests: 1 });

/** Objects crossing the picture at different heights and speeds, so some pass through the zone. */
function message(stream: string, frame: number): string {
  return JSON.stringify({
    stream, run, frame, videoTime: frame / 25, sentAt: Date.now(),
    tracks: Array.from({ length: tracks }, (_, i) => {
      const x = ((frame * (1 + (i % 5)) * 0.0004 + i * 0.137) % 1.1) - 0.05;
      const y = (i + 0.5) / tracks;
      return { id: i + 1, class: i % 3 ? 'car' : 'person', confidence: 0.8, box: [x, y - 0.03, x + 0.03, y], lat: 30.95, lon: 75.6 };
    }),
  });
}

try {
  await producer.connect();
  for (const name of names) {
    await pool.query('INSERT INTO zones (stream, name, polygon) VALUES ($1, $2, $3)', [name, 'load', JSON.stringify([[0.4, 0.3], [0.6, 0.3], [0.6, 0.7], [0.4, 0.7]])]);
  }
  const started = performance.now();
  for (let from = 0; from < frames; from += 50) {
    const batch = Array.from({ length: Math.min(50, frames - from) }, (_, i) => from + i);
    await producer.send({
      topic: 'detections', compression: CompressionTypes.GZIP,
      messages: names.flatMap((name) => batch.map((frame) => ({ key: name, value: message(name, frame) }))),
    });
  }
  const sent = (performance.now() - started) / 1000;
  const limit = performance.now() + 300_000;
  for (;;) {
    const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM stream_progress WHERE run = $1 AND frame = $2', [run, frames - 1]);
    if (rows[0]!.n === streams) break;
    if (performance.now() > limit) throw new Error(`only ${rows[0]!.n} of ${streams} streams finished within 5 minutes`);
    await new Promise((r) => setTimeout(r, 50));
  }
  const seconds = (performance.now() - started) / 1000;
  const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM incidents WHERE stream = ANY($1)', [names]);
  const result = {
    streams, framesPerStream: frames, tracksPerFrame: tracks, sendSeconds: +sent.toFixed(1), totalSeconds: +seconds.toFixed(1),
    framesPerSecond: Math.round((streams * frames) / seconds), incidents: rows[0]!.n,
  };
  console.log(JSON.stringify(result, null, 2));
  if (values.out) await writeFile(values.out, `${JSON.stringify(result, null, 2)}\n`);
} finally {
  await producer.disconnect();
  await pool.query('DELETE FROM incidents WHERE stream = ANY($1)', [names]);
  await pool.query('DELETE FROM zones WHERE stream = ANY($1)', [names]);
  await pool.query('DELETE FROM stream_progress WHERE stream = ANY($1)', [names]);
  await pool.end();
}
