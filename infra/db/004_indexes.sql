-- The alert list is sorted by id, so these replace indexes that were sorted by date.
-- Measurements are in docs/DATABASE.md.
DROP INDEX incidents_by_stream;
CREATE INDEX incidents_by_stream ON incidents (stream, id DESC);
DROP INDEX incidents_open;
CREATE INDEX incidents_open ON incidents (id DESC) WHERE acknowledged_at IS NULL;
