import type { Pool } from 'pg';

/** Turns texts into vectors of equal length whose closeness means closeness in meaning. */
export type Embed = (texts: string[]) => Promise<number[][]>;
export interface Filter { hours: number; stream?: string | undefined }
export interface Source { id: number; text: string }
export interface ZoneCount { zone: string; stream: string; count: number; serious: number }
export interface Facts { total: number; open: number; byLevel: Record<string, number>; byZone: ZoneCount[]; quietest: ZoneCount | null; mostSerious: ZoneCount | null; byClass: Record<string, number> }

const ZONE_TIME = process.env.TIME_ZONE ?? 'Asia/Kolkata';
const SIGNALS: Record<string, string> = {
  entered: 'entered the zone', inside: 'was first seen inside the zone', loitering: 'stayed over 10 seconds', group: 'three or more people together', approaching: 'moved toward the zone',
};
interface Row { id: number; stream: string; zone: string; class: string; level: string; score: number; signals: string[]; createdAt: Date }

export function describe(r: Row): string {
  const time = r.createdAt.toLocaleString('en-IN', { timeZone: ZONE_TIME, dateStyle: 'medium', timeStyle: 'short' });
  return `${time}: ${r.level} alert, ${r.class} at zone ${r.zone} on camera ${r.stream}, score ${r.score}: ${r.signals.map((s) => SIGNALS[s] ?? s).join(', ')}`;
}

/** Adds incidents that are not searchable yet. Returns how many, so the caller knows whether to go on. */
export async function indexNew(pool: Pool, embed: Embed, limit = 64): Promise<number> {
  const { rows } = await pool.query<Row>(
    `SELECT i.id::int, i.stream, z.name AS zone, i.class, i.level, i.score, i.signals, i.created_at AS "createdAt"
     FROM incidents i JOIN zones z ON z.id = i.zone_id
     WHERE NOT EXISTS (SELECT 1 FROM incident_search s WHERE s.incident_id = i.id) ORDER BY i.id DESC LIMIT $1`, [limit]);
  if (rows.length === 0) return 0;
  const texts = rows.map(describe);
  const vectors = await embed(texts);
  await pool.query(
    `INSERT INTO incident_search (incident_id, text, embedding)
     SELECT id, text, vector::public.vector FROM unnest($1::bigint[], $2::text[], $3::text[]) AS t (id, text, vector) ON CONFLICT DO NOTHING`,
    [rows.map((r) => r.id), texts, vectors.map((v) => JSON.stringify(v))]);
  return rows.length;
}

const WHERE = 'i.created_at >= now() - make_interval(hours => $1) AND ($2::text IS NULL OR i.stream = $2)';

/**
 * The best matching incidents within the chosen time and camera. Those whose level, type or zone is named in
 * the question come first, then the closest in meaning, which finds "people" for "person".
 * One alert of each kind comes before repeats, or many similar alerts would hide a rare one.
 */
export async function closest(pool: Pool, embed: Embed, question: string, filter: Filter, limit = 6): Promise<Source[]> {
  const [vector] = await embed([question]);
  // Sorting the filtered rows exactly, because an approximate index can return too few once a filter is applied.
  const { rows } = await pool.query<Source>(
    `WITH chosen AS MATERIALIZED (
       SELECT s.incident_id, s.text, s.embedding,
         (strpos($3, lower(i.level)) > 0)::int + (strpos($3, lower(i.class)) > 0)::int + (strpos($3, lower(z.name)) > 0)::int AS named,
         row_number() OVER (PARTITION BY i.zone_id, i.class, i.level, i.signals ORDER BY i.id DESC) AS repeat
       FROM incident_search s JOIN incidents i ON i.id = s.incident_id JOIN zones z ON z.id = i.zone_id
       WHERE ${WHERE} ORDER BY i.id DESC LIMIT 20000)
     SELECT incident_id::int AS id, text FROM chosen ORDER BY repeat > 1, named DESC, embedding OPERATOR(public.<=>) $4::public.vector, incident_id DESC LIMIT $5`,
    [filter.hours, filter.stream ?? null, question.toLowerCase(), JSON.stringify(vector), limit]);
  return rows;
}

/** Exact counts from the database. Small language models are poor at counting and comparing. */
export async function facts(pool: Pool, filter: Filter): Promise<Facts> {
  const values = [filter.hours, filter.stream ?? null];
  const [totals, levels, zones, classes] = await Promise.all([
    pool.query<{ total: number; open: number }>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE acknowledged_at IS NULL)::int AS open FROM incidents i WHERE ${WHERE}`, values),
    pool.query<{ name: string; n: number }>(`SELECT level AS name, count(*)::int AS n FROM incidents i WHERE ${WHERE} GROUP BY 1 ORDER BY 2 DESC`, values),
    pool.query<ZoneCount>(`SELECT z.name AS zone, i.stream, count(*)::int AS count, count(*) FILTER (WHERE i.level = 'serious')::int AS serious FROM incidents i JOIN zones z ON z.id = i.zone_id WHERE ${WHERE} GROUP BY 1, 2 ORDER BY 3 DESC, 1`, values),
    pool.query<{ name: string; n: number }>(`SELECT class AS name, count(*)::int AS n FROM incidents i WHERE ${WHERE} GROUP BY 1 ORDER BY 2 DESC`, values),
  ]);
  const mostSerious = zones.rows.reduce<ZoneCount | null>((best, z) => (z.serious > (best?.serious ?? 0) ? z : best), null);
  const map = (rows: { name: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.name, r.n]));
  return { ...totals.rows[0]!, byLevel: map(levels.rows), byZone: zones.rows.slice(0, 5), quietest: zones.rows.at(-1) ?? null, mostSerious, byClass: map(classes.rows) };
}
