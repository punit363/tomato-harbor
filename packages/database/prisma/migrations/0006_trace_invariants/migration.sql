-- Raw payloads are never retained: only the versioned metadata allowlist.
ALTER TABLE trace_records ADD CONSTRAINT trace_records_metadata CHECK (
  kind IN ('request', 'attempt', 'budget') AND fingerprint ~ '^[a-f0-9]{64}$'
  AND jsonb_typeof(event) = 'object'
  AND event->>'schemaVersion' IS NOT NULL AND event->>'schemaVersion' = '1'
  AND event->>'eventId' IS NOT NULL AND lower(event->>'eventId') = event_id::text
  AND event->>'requestId' IS NOT NULL AND lower(event->>'requestId') = request_id::text
  AND event->>'kind' IS NOT NULL AND event->>'kind' = kind
  AND (event - ARRAY['schemaVersion','eventId','requestId','occurredAt','kind','teamId','keyId','attemptId','reservationId','provider','modelHash','ordinal','status','errorCode','httpStatus','durationMs','firstChunkMs','inputTokens','cachedInputTokens','outputTokens','totalNanorupees','pricingVersion']::text[]) = '{}'::jsonb
);
ALTER TABLE trace_rejections ADD CONSTRAINT trace_rejections_valid CHECK (
  reason IN ('invalid_fields', 'oversized_payload', 'invalid_json', 'invalid_event', 'event_id_conflict')
  AND payload_hash ~ '^[a-f0-9]{64}$' AND message_id ~ '^[0-9]{1,20}-[0-9]{1,20}$'
);
