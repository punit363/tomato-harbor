-- Existing accounting-only rows can retain NULL; confirmed provider usage is exact.
ALTER TABLE budget_settlements ADD CONSTRAINT budget_settlements_usage_valid CHECK (
  usage IS NULL OR CASE WHEN
    jsonb_typeof(usage) = 'object'
    AND jsonb_typeof(usage->'inputTokens') = 'string'
    AND jsonb_typeof(usage->'cachedInputTokens') = 'string'
    AND jsonb_typeof(usage->'outputTokens') = 'string'
    AND usage->>'inputTokens' ~ '^(0|[1-9][0-9]{0,18})$'
    AND usage->>'cachedInputTokens' ~ '^(0|[1-9][0-9]{0,18})$'
    AND usage->>'outputTokens' ~ '^(0|[1-9][0-9]{0,18})$'
  THEN
    (usage->>'inputTokens')::numeric + (usage->>'outputTokens')::numeric = tokens::numeric
    AND (usage->>'cachedInputTokens')::numeric <= (usage->>'inputTokens')::numeric
  ELSE false END
);
