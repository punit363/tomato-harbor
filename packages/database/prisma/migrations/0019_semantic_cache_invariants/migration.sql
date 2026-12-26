BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE semantic_cache_entries ADD CONSTRAINT semantic_cache_binding CHECK (
  context_hash ~ '^[a-f0-9]{64}$' AND
  intent IN ('refund-policy', 'refund-timing', 'payment-methods', 'support-hours')
);
ALTER TABLE semantic_cache_entries ADD CONSTRAINT semantic_cache_answer_bounds CHECK (
  octet_length(content) BETWEEN 1 AND 65536 AND btrim(content) <> '' AND
  char_length(model) BETWEEN 1 AND 256
);
ALTER TABLE semantic_cache_entries ADD CONSTRAINT semantic_cache_lifetime CHECK (
  expires_at > created_at AND expires_at <= created_at + INTERVAL '1 hour'
);

COMMIT;
