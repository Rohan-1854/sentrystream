CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username      text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin', 'operator')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE incidents ADD FOREIGN KEY (acknowledged_by) REFERENCES users (id);

-- Each login starts a family. Every refresh replaces the token inside that family.
-- Seeing a replaced token again means it was copied, so the whole family is ended.
CREATE TABLE refresh_tokens (
  hash       bytea PRIMARY KEY,
  family     uuid NOT NULL,
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX refresh_tokens_family ON refresh_tokens (family);

-- Remembers the answer to a request, so a retry gets the same answer and no second effect.
CREATE TABLE idempotency_keys (
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  key        text NOT NULL,
  request    text NOT NULL,
  response   json NOT NULL, -- not jsonb, which would reorder the fields
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
