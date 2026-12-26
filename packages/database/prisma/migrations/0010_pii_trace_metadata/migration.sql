-- Allow count-only PII metadata; preserve existing routing constraints and trace rows.
-- Apply before deploying the updated trace consumer/producer.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE trace_records DROP CONSTRAINT trace_records_metadata;
ALTER TABLE trace_records ADD CONSTRAINT trace_records_metadata CHECK (
  kind IN ('request', 'attempt', 'budget') AND fingerprint ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof(event) = 'object'
  AND event->>'schemaVersion' IS NOT NULL AND event->>'schemaVersion' = '1'
  AND event->>'eventId' IS NOT NULL AND lower(event->>'eventId') = event_id::text
  AND event->>'requestId' IS NOT NULL AND lower(event->>'requestId') = request_id::text
  AND event->>'kind' IS NOT NULL AND event->>'kind' = kind
  AND (event - ARRAY['schemaVersion','eventId','requestId','occurredAt','kind','teamId','keyId','attemptId','reservationId','provider','modelHash','ordinal','status','errorCode','httpStatus','durationMs','firstChunkMs','inputTokens','cachedInputTokens','outputTokens','totalNanorupees','pricingVersion','requestedModelHash','responseModelHash','preferredProvider','preferredModelHash','fallback','fallbackAttempted','routeAttempts','routingStrategy','routingRevision','routingBasis','routeHash','piiVersion','redactions','piiStatus']::text[]) = '{}'::jsonb
  AND (NOT event ? 'requestedModelHash' OR (
    jsonb_typeof(event->'requestedModelHash') = 'string' AND event->>'requestedModelHash' ~ '^[a-f0-9]{64}$'))
  AND (NOT event ? 'responseModelHash' OR (
    jsonb_typeof(event->'responseModelHash') = 'string' AND event->>'responseModelHash' ~ '^[a-f0-9]{64}$'))
  AND (NOT event ? 'preferredModelHash' OR (
    jsonb_typeof(event->'preferredModelHash') = 'string' AND event->>'preferredModelHash' ~ '^[a-f0-9]{64}$'))
  AND (NOT event ? 'preferredProvider' OR (
    jsonb_typeof(event->'preferredProvider') = 'string' AND event->>'preferredProvider' IN ('openai', 'gemini')))
  AND (NOT event ? 'fallback' OR jsonb_typeof(event->'fallback') = 'boolean')
  AND (NOT event ? 'fallbackAttempted' OR jsonb_typeof(event->'fallbackAttempted') = 'boolean')
  AND (NOT event ? 'routeAttempts' OR (
    jsonb_typeof(event->'routeAttempts') = 'number'
    AND event->>'routeAttempts' ~ '^[0-9]{1,16}$'
    AND (event->>'routeAttempts')::numeric <= 9007199254740991))
);

ALTER TABLE trace_records ADD CONSTRAINT trace_records_pii CHECK (
  (NOT event ? 'piiStatus' OR (jsonb_typeof(event->'piiStatus') = 'string' AND event->>'piiStatus' IN ('clean','redacted','rejected')))
  AND (NOT event ? 'piiVersion' OR (jsonb_typeof(event->'piiVersion') = 'string' AND event->>'piiVersion' = 'patterns-v1'))
  AND (NOT event ? 'redactions' OR (
    jsonb_typeof(event->'redactions') = 'object'
    AND ((event->'redactions') - ARRAY['email','phone','aadhaar','pan']::text[]) = '{}'::jsonb
    AND event->'redactions'->'email' IS NOT NULL AND jsonb_typeof(event->'redactions'->'email') = 'number'
    AND event->'redactions'->>'email' ~ '^[0-9]{1,7}$' AND (event->'redactions'->>'email')::numeric <= 1000000
    AND event->'redactions'->'phone' IS NOT NULL AND jsonb_typeof(event->'redactions'->'phone') = 'number'
    AND event->'redactions'->>'phone' ~ '^[0-9]{1,7}$' AND (event->'redactions'->>'phone')::numeric <= 1000000
    AND event->'redactions'->'aadhaar' IS NOT NULL AND jsonb_typeof(event->'redactions'->'aadhaar') = 'number'
    AND event->'redactions'->>'aadhaar' ~ '^[0-9]{1,7}$' AND (event->'redactions'->>'aadhaar')::numeric <= 1000000
    AND event->'redactions'->'pan' IS NOT NULL AND jsonb_typeof(event->'redactions'->'pan') = 'number'
    AND event->'redactions'->>'pan' ~ '^[0-9]{1,7}$' AND (event->'redactions'->>'pan')::numeric <= 1000000
  ))
);

COMMIT;
