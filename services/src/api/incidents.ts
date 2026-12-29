import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { transaction } from '../common/db.js';

export const Search = z.object({
  stream: z.string().max(64).optional(),
  level: z.enum(['minor', 'check', 'serious']).optional(),
  open: z.boolean().optional(),
  text: z.string().max(100).optional(),
  before: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export type Search = z.infer<typeof Search>;

export interface Incident {
  id: number; stream: string; zone: string; trackId: number; class: string; score: number; level: string;
  signals: string[]; firstVideoS: number; lastVideoS: number; lat: number; lon: number;
  createdAt: Date; acknowledgedAt: Date | null; acknowledgedBy: string | null;
}

const COLUMNS = `i.id::int, i.stream, z.name AS zone, i.track_id AS "trackId", i.class, i.score, i.level, i.signals,
  i.first_video_s AS "firstVideoS", i.last_video_s AS "lastVideoS", i.lat, i.lon, i.created_at AS "createdAt",
  i.acknowledged_at AS "acknowledgedAt", u.username AS "acknowledgedBy"`;
const FROM = 'FROM incidents i JOIN zones z ON z.id = i.zone_id LEFT JOIN users u ON u.id = i.acknowledged_by';

export class IncidentsService {
  constructor(private readonly pool: Pool) {}

  /** Newest first. `before` continues from the last id seen, which stays fast on any page. */
  async search(search: Search): Promise<Incident[]> {
    const where: string[] = [];
    const values: unknown[] = [];
    const add = (sql: (n: string) => string, value: unknown) => {
      values.push(value);
      where.push(sql(`$${values.length}`));
    };
    if (search.stream) add((n) => `i.stream = ${n}`, search.stream);
    if (search.level) add((n) => `i.level = ${n}`, search.level);
    if (search.open !== undefined) where.push(`i.acknowledged_at IS ${search.open ? '' : 'NOT '}NULL`);
    if (search.text) add((n) => `(strpos(lower(z.name), lower(${n})) > 0 OR strpos(lower(i.class), lower(${n})) > 0)`, search.text);
    if (search.before) add((n) => `i.id < ${n}`, search.before);
    values.push(search.limit);
    const { rows } = await this.pool.query<Incident>(
      `SELECT ${COLUMNS} ${FROM} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.id DESC LIMIT $${values.length}`,
      values,
    );
    return rows;
  }

  async get(id: number, db: Pick<Pool, 'query'> = this.pool): Promise<Incident> {
    const { rows } = await db.query<Incident>(`SELECT ${COLUMNS} ${FROM} WHERE i.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('No such incident');
    return rows[0];
  }

  /** Safe to retry: the same key returns the first answer without acting again. */
  async acknowledge(id: number, userId: number, key: string): Promise<Incident> {
    const request = `acknowledge:${id}`;
    return transaction(this.pool, async (db) => {
      // Makes two requests with the same key wait for each other.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${userId}:${key}`]);
      const earlier = await db.query<{ request: string; response: Incident }>(
        'SELECT request, response FROM idempotency_keys WHERE user_id = $1 AND key = $2',
        [userId, key],
      );
      if (earlier.rows[0]) {
        if (earlier.rows[0].request !== request) throw new ConflictException('This key was used for another request');
        return earlier.rows[0].response;
      }
      const changed = await db.query(
        'UPDATE incidents SET acknowledged_at = now(), acknowledged_by = $2 WHERE id = $1 AND acknowledged_at IS NULL',
        [id, userId],
      );
      const incident = await this.get(id, db);
      if (changed.rowCount === 0) throw new ConflictException(`Already acknowledged by ${incident.acknowledgedBy}`);
      await db.query('INSERT INTO idempotency_keys (user_id, key, request, response) VALUES ($1, $2, $3, $4)', [
        userId, key, request, JSON.stringify(incident),
      ]);
      return incident;
    });
  }

  /** Incidents per local hour, including hours with none. India is 5:30 ahead, so UTC hours would start at half past. */
  async hourly(hours: number): Promise<{ hour: Date; level: string; count: number }[]> {
    const { rows } = await this.pool.query<{ hour: Date; level: string; count: number }>(
      // Counting first keeps PostgreSQL's cost guess small. Joining the raw rows made it spend 200 ms or more compiling the query.
      `WITH counted AS (
         SELECT date_trunc('hour', created_at, $2) AS hour, level, count(*)::int AS n FROM incidents
         WHERE created_at >= date_trunc('hour', now(), $2) - make_interval(hours => $1 - 1) GROUP BY 1, 2)
       SELECT h AS hour, l.level, coalesce(c.n, 0) AS count
       FROM generate_series(date_trunc('hour', now(), $2) - make_interval(hours => $1 - 1), date_trunc('hour', now(), $2), '1 hour') h
       CROSS JOIN (VALUES ('minor'), ('check'), ('serious')) l (level)
       LEFT JOIN counted c ON c.hour = h AND c.level = l.level ORDER BY h, l.level`,
      [hours, process.env.TIME_ZONE ?? 'Asia/Kolkata'],
    );
    return rows;
  }
}
