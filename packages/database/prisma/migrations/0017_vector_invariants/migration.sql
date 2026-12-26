-- No plaintext questions/answers are stored in this vector-only foundation.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE embedding_candidates ADD CONSTRAINT embedding_candidates_profile CHECK (
  profile_id ~ '^embedding-v1-[a-f0-9]{64}$'
);
ALTER TABLE embedding_candidates ADD CONSTRAINT embedding_candidates_unit_vector CHECK (
  vector_dims(embedding) = 768 AND abs(vector_norm(embedding) - 1) < 0.0001
);

COMMIT;
