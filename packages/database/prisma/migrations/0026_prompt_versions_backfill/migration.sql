BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE prompt_versions ADD CONSTRAINT prompt_versions_bounds CHECK (
  version > 0 AND octet_length(template) BETWEEN 1 AND 16384 AND btrim(template) <> ''
);
INSERT INTO prompt_versions(team_id,name,version,template,created_at)
SELECT team_id,name,1,template,created_at FROM prompt_templates;
CREATE FUNCTION reject_prompt_version_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Prompt versions are immutable';
END $$;
CREATE TRIGGER prompt_versions_immutable BEFORE UPDATE ON prompt_versions
FOR EACH ROW EXECUTE FUNCTION reject_prompt_version_update();
COMMIT;
