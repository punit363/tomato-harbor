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
  AND (event - ARRAY['schemaVersion','eventId','requestId','occurredAt','kind','teamId','keyId','attemptId','reservationId','provider','modelHash','ordinal','status','errorCode','httpStatus','durationMs','firstChunkMs','inputTokens','cachedInputTokens','outputTokens','totalNanorupees','pricingVersion','requestedModelHash','responseModelHash','preferredProvider','preferredModelHash','fallback','fallbackAttempted','routeAttempts','routingStrategy','routingRevision','routingBasis','routeHash','piiVersion','redactions','piiStatus','topicsVersion','topicsRevision','topicsStatus','schemaValidatorVersion','schemaValidation','attemptPurpose','schemaRepairVersion','schemaRepairStatus','schemaRepairDurationMs','cacheExact','cacheSemantic','cacheLookupMs','cacheEmbeddingAttempts','cacheEstimateMethod','cacheGrossOutputNanorupees','cacheEstimatePricingVersion']::text[]) = '{}'::jsonb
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

ALTER TABLE trace_records ADD CONSTRAINT trace_records_cache CHECK (
  (NOT event ? 'cacheExact' OR (jsonb_typeof(event->'cacheExact') = 'string' AND event->>'cacheExact' IN ('hit','miss','bypass','unavailable'))) AND
  (NOT event ? 'cacheSemantic' OR (jsonb_typeof(event->'cacheSemantic') = 'string' AND event->>'cacheSemantic' IN ('hit','miss','bypass','unavailable'))) AND
  (NOT event ? 'cacheLookupMs' OR (jsonb_typeof(event->'cacheLookupMs') = 'number' AND (event->>'cacheLookupMs')::numeric BETWEEN 0 AND 300000)) AND
  (NOT event ? 'cacheEmbeddingAttempts' OR (jsonb_typeof(event->'cacheEmbeddingAttempts') = 'number' AND event->>'cacheEmbeddingAttempts' IN ('0','1'))) AND
  (NOT event ? 'cacheEstimateMethod' OR (jsonb_typeof(event->'cacheEstimateMethod') = 'string' AND event->>'cacheEstimateMethod' = 'utf8_output_div4_v1')) AND
  (NOT event ? 'cacheGrossOutputNanorupees' OR (jsonb_typeof(event->'cacheGrossOutputNanorupees') = 'string' AND event->>'cacheGrossOutputNanorupees' ~ '^[0-9]{1,30}$')) AND
  (NOT event ? 'cacheEstimatePricingVersion' OR (jsonb_typeof(event->'cacheEstimatePricingVersion') = 'string' AND event->>'cacheEstimatePricingVersion' ~ '^pricing-v1-[a-f0-9]{64}$'))
);
COMMIT;
