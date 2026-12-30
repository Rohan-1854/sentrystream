-- Runs that are over. Kafka can resend the end of an old run after a crash; without this it would look like a new run.
ALTER TABLE stream_progress ADD COLUMN past_runs text[] NOT NULL DEFAULT '{}';
