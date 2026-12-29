-- In "public" by name, so test schemas share the one copy.
CREATE EXTENSION IF NOT EXISTS vector SCHEMA public;

-- One line of text per incident and its meaning as 384 numbers, for the question service.
CREATE TABLE incident_search (
  incident_id bigint PRIMARY KEY REFERENCES incidents (id) ON DELETE CASCADE,
  text        text NOT NULL,
  embedding   public.vector(384) NOT NULL
);
CREATE INDEX incident_search_meaning ON incident_search USING hnsw (embedding public.vector_cosine_ops);
