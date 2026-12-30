import type { Pool, PoolClient } from 'pg';
import { transaction } from '../common/db.js';
import type { DetectionMessage, Zone } from '../common/messages.js';
import { type EngineState, type IncidentUpdate, step } from './engine.js';

/** One worker per stream, one run after another. A run older than these would be treated as new. */
export const REMEMBERED_RUNS = 50;

/**
 * Applies messages for one stream. Progress, incidents and outgoing alerts are saved
 * in one transaction: after a crash either all of a batch happened or none of it did.
 */
export async function processBatch(pool: Pool, stream: string, messages: DetectionMessage[]): Promise<number> {
  return transaction(pool, async (db) => {
    await db.query(
      `INSERT INTO stream_progress (stream, run, frame, state) VALUES ($1, '', -1, '{}') ON CONFLICT DO NOTHING`,
      [stream],
    );
    const saved = await db.query<{ run: string; frame: number; state: EngineState; past_runs: string[] }>(
      'SELECT run, frame, state, past_runs FROM stream_progress WHERE stream = $1 FOR UPDATE',
      [stream],
    );
    let { run, frame, state } = saved.rows[0]!;
    const past = saved.rows[0]!.past_runs;
    const zones = (
      await db.query<Zone>('SELECT id::int, name, polygon FROM zones WHERE stream = $1 AND active ORDER BY id', [stream])
    ).rows;

    let applied = 0;
    for (const message of messages) {
      if (past.includes(message.run)) continue; // the end of an older run, sent again after a crash
      if (message.run !== run) {
        if (run) past.push(run);
        [run, frame, state] = [message.run, -1, {}];
      }
      if (message.frame <= frame) continue; // sent twice by a restarted worker
      for (const update of step(state, message, zones)) await save(db, stream, update);
      frame = message.frame;
      applied++;
    }
    if (applied > 0) {
      await db.query(
        'UPDATE stream_progress SET run = $2, frame = $3, state = $4, past_runs = $5, updated_at = now() WHERE stream = $1',
        [stream, run, frame, JSON.stringify(state), past.slice(-REMEMBERED_RUNS)],
      );
    }
    return applied;
  });
}

async function save(db: PoolClient, stream: string, u: IncidentUpdate): Promise<void> {
  // The WHERE keeps a full replay from lowering a score or announcing it again.
  const result = await db.query<{ id: string }>(
    `INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (key) DO UPDATE SET score = EXCLUDED.score, level = EXCLUDED.level, signals = EXCLUDED.signals,
       last_video_s = EXCLUDED.last_video_s, lat = EXCLUDED.lat, lon = EXCLUDED.lon, updated_at = now()
     WHERE jsonb_array_length(incidents.signals) < jsonb_array_length(EXCLUDED.signals)
     RETURNING id`,
    [u.key, stream, u.zoneId, u.trackId, u.class, u.score, u.level, JSON.stringify(u.signals), u.first, u.last, u.lat, u.lon],
  );
  const id = result.rows[0]?.id;
  if (id && u.level !== 'minor') {
    await db.query('INSERT INTO outbox (topic, key, body) VALUES ($1, $2, $3)', [
      'alerts', stream, JSON.stringify({ incidentId: Number(id), stream, ...u }),
    ]);
  }
}
