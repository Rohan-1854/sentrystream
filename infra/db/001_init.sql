CREATE TABLE zones (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stream     text NOT NULL,
  name       text NOT NULL,
  -- Corners as fractions of the image, [[x, y], ...]. Valid while the camera hovers.
  polygon    jsonb NOT NULL CHECK (jsonb_typeof(polygon) = 'array' AND jsonb_array_length(polygon) >= 3),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stream, name)
);

-- How far each stream has been processed, with the engine's memory at that point.
-- Saved in the same transaction as the alerts, so the two can never disagree.
CREATE TABLE stream_progress (
  stream     text PRIMARY KEY,
  run        text NOT NULL,
  frame      integer NOT NULL,
  state      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE incidents (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Built from the video position, so replaying the same frames gives the same key.
  key             text NOT NULL UNIQUE,
  stream          text NOT NULL,
  zone_id         bigint NOT NULL REFERENCES zones (id),
  track_id        integer NOT NULL,
  class           text NOT NULL,
  score           smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  level           text NOT NULL CHECK (level IN ('minor', 'check', 'serious')),
  signals         jsonb NOT NULL,
  first_video_s   double precision NOT NULL,
  last_video_s    double precision NOT NULL,
  lat             double precision NOT NULL,
  lon             double precision NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by bigint
);
CREATE INDEX incidents_recent ON incidents (created_at DESC, id DESC);
CREATE INDEX incidents_by_stream ON incidents (stream, created_at DESC);
-- Partial: operators mostly look at the few open ones that matter.
CREATE INDEX incidents_open ON incidents (created_at DESC) WHERE acknowledged_at IS NULL AND level <> 'minor';

-- Messages waiting to go to Kafka, written in the same transaction as the incident.
CREATE TABLE outbox (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic      text NOT NULL,
  key        text NOT NULL,
  body       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
