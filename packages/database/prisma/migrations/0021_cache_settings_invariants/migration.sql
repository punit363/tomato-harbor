BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE team_cache_settings ADD CONSTRAINT team_cache_settings_valid CHECK (
  revision > 0 AND jsonb_typeof(config) = 'object' AND
  config ?& ARRAY['ttlSeconds','minSimilarity'] AND
  config - 'ttlSeconds' - 'minSimilarity' = '{}'::jsonb AND
  CASE WHEN jsonb_typeof(config->'ttlSeconds') = 'number' AND jsonb_typeof(config->'minSimilarity') = 'number' THEN
    (config->>'ttlSeconds')::numeric BETWEEN 1 AND 86400 AND
    trunc((config->>'ttlSeconds')::numeric) = (config->>'ttlSeconds')::numeric AND
    (config->>'minSimilarity')::numeric BETWEEN 0.8 AND 1
  ELSE false END
);
ALTER TABLE semantic_cache_entries DROP CONSTRAINT semantic_cache_lifetime;
ALTER TABLE semantic_cache_entries ADD CONSTRAINT semantic_cache_lifetime CHECK (
  expires_at > created_at AND expires_at <= created_at + INTERVAL '24 hours'
);
COMMIT;
