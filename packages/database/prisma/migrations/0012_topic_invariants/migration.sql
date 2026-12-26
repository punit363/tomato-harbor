-- Allow outcome-only topic policy metadata; preserve existing trace/privacy constraints.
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
  AND (event - ARRAY['schemaVersion','eventId','requestId','occurredAt','kind','teamId','keyId','attemptId','reservationId','provider','modelHash','ordinal','status','errorCode','httpStatus','durationMs','firstChunkMs','inputTokens','cachedInputTokens','outputTokens','totalNanorupees','pricingVersion','requestedModelHash','responseModelHash','preferredProvider','preferredModelHash','fallback','fallbackAttempted','routeAttempts','routingStrategy','routingRevision','routingBasis','routeHash','piiVersion','redactions','piiStatus','topicsVersion','topicsRevision','topicsStatus']::text[]) = '{}'::jsonb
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

ALTER TABLE trace_records ADD CONSTRAINT trace_records_topics CHECK (
  (NOT event ? 'topicsVersion' OR (jsonb_typeof(event->'topicsVersion') = 'string' AND event->>'topicsVersion' = 'literal-v1'))
  AND (NOT event ? 'topicsStatus' OR (jsonb_typeof(event->'topicsStatus') = 'string' AND event->>'topicsStatus' IN ('pending','allowed','blocked','rejected','unavailable')))
  AND (NOT event ? 'topicsRevision' OR (jsonb_typeof(event->'topicsRevision') = 'number'
    AND event->>'topicsRevision' ~ '^[0-9]{1,10}$' AND (event->>'topicsRevision')::numeric <= 2147483647))
);
ALTER TABLE team_topic_policies ADD CONSTRAINT team_topic_policies_valid CHECK (
  revision > 0 AND jsonb_typeof(config) = 'object'
  AND jsonb_typeof(config->'schemaVersion') = 'number' AND config->>'schemaVersion' IS NOT NULL AND config->>'schemaVersion' = '1'
  AND config->'topics' IS NOT NULL AND jsonb_typeof(config->'topics') = 'array' AND jsonb_array_length(config->'topics') <= 20
);

COMMIT;
