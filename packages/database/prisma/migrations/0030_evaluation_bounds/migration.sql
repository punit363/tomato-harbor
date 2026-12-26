BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE evaluation_runs ADD CONSTRAINT evaluation_runs_bounds CHECK (
  fingerprint ~ '^[a-f0-9]{64}$' AND octet_length(definition::text) <= 131072
  AND status IN ('queued','running','completed','completed_with_errors','failed')
  AND (status <> 'running' OR (lease_token IS NOT NULL AND lease_until IS NOT NULL AND worker_key_id IS NOT NULL))
  AND (status NOT IN ('completed','completed_with_errors','failed') OR finished_at IS NOT NULL)
);
ALTER TABLE evaluation_case_results ADD CONSTRAINT evaluation_case_results_bounds CHECK (
  case_index BETWEEN 0 AND 199 AND prompt_version > 0
  AND provider IN ('openai','gemini') AND length(model) BETWEEN 1 AND 256
  AND status IN ('pending','running','succeeded','failed','uncertain')
  AND cost_status IN ('unknown','uncertain','confirmed')
  AND (cost_nanorupees IS NULL OR cost_nanorupees >= 0)
  AND ((cost_status = 'confirmed' AND cost_nanorupees IS NOT NULL) OR (cost_status <> 'confirmed' AND cost_nanorupees IS NULL))
  AND (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 3600000)
  AND (prediction IS NULL OR octet_length(prediction::text) <= 8192)
  AND (usage IS NULL OR octet_length(usage::text) <= 1024)
  AND (status <> 'succeeded' OR (prediction IS NOT NULL AND error_code IS NULL))
  AND (status NOT IN ('succeeded','failed','uncertain') OR finished_at IS NOT NULL)
);
CREATE FUNCTION preserve_evaluation_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('succeeded','failed','uncertain') THEN
    RAISE EXCEPTION 'Completed evaluation results are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER evaluation_case_results_immutable BEFORE UPDATE ON evaluation_case_results
FOR EACH ROW EXECUTE FUNCTION preserve_evaluation_result();
COMMIT;
