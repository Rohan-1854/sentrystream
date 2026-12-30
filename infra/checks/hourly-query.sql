-- Times the hourly chart query against the same query without counting first. Uses 300,000 made-up alerts over 90 days, 20 cameras.
-- Run it in an EMPTY scratch database that has the tables from infra/db, never in the real one.
\set ON_ERROR_STOP on
\pset pager off
SELECT count(*) = 0 AS empty FROM incidents \gset
\if :empty
\else
  \echo 'This database has alerts. Use an empty one.'
  \quit
\endif
SELECT setseed(0.5);
INSERT INTO zones (stream, name, polygon) SELECT 'cam-' || n, 'zone', '[[0,0],[1,0],[1,1]]' FROM generate_series(1, 20) n;
INSERT INTO incidents (key, stream, zone_id, track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon, created_at)
SELECT 'bench-' || n, z.stream, z.id, n, 'car', 10, (ARRAY['minor','check','serious'])[1 + n % 3], '["approaching"]', 0, 1, 0, 0,
       now() - random() * interval '90 days'
FROM generate_series(1, 300000) n JOIN (SELECT id, stream, row_number() OVER (ORDER BY id) AS r FROM zones) z ON z.r = 1 + n % 20;
VACUUM ANALYZE incidents;
SHOW jit;
PREPARE joined AS
  SELECT h AS hour, l.level, count(i.id)::int AS count
  FROM generate_series(date_trunc('hour', now(), 'Asia/Kolkata') - interval '23 hours', date_trunc('hour', now(), 'Asia/Kolkata'), '1 hour') h
  CROSS JOIN (VALUES ('minor'), ('check'), ('serious')) l (level)
  LEFT JOIN incidents i ON i.created_at >= h AND i.created_at < h + interval '1 hour' AND i.level = l.level
  GROUP BY h, l.level ORDER BY h, l.level;
PREPARE counted AS
  WITH counted AS (
    SELECT date_trunc('hour', created_at, 'Asia/Kolkata') AS hour, level, count(*)::int AS n FROM incidents
    WHERE created_at >= date_trunc('hour', now(), 'Asia/Kolkata') - interval '23 hours' GROUP BY 1, 2)
  SELECT h AS hour, l.level, coalesce(c.n, 0) AS count
  FROM generate_series(date_trunc('hour', now(), 'Asia/Kolkata') - interval '23 hours', date_trunc('hour', now(), 'Asia/Kolkata'), '1 hour') h
  CROSS JOIN (VALUES ('minor'), ('check'), ('serious')) l (level)
  LEFT JOIN counted c ON c.hour = h AND c.level = l.level ORDER BY h, l.level;
\echo 'JOINED'
EXPLAIN (ANALYZE, SUMMARY) EXECUTE joined;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE joined;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE joined;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE joined;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE joined;
\echo 'COUNTED'
EXPLAIN (ANALYZE, SUMMARY) EXECUTE counted;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE counted;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE counted;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE counted;
EXPLAIN (ANALYZE, SUMMARY) EXECUTE counted;
