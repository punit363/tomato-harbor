BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
-- Cover writes by the previous gateway release before and after the backfill.
LOCK TABLE prompt_templates IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE prompt_versions ADD CONSTRAINT prompt_versions_bounds CHECK (
  version > 0 AND octet_length(template) BETWEEN 1 AND 16384 AND btrim(template) <> ''
);
INSERT INTO prompt_versions(team_id,name,version,template,created_at)
SELECT team_id,name,1,template,created_at FROM prompt_templates;
CREATE FUNCTION initialize_prompt_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.prompt_versions(team_id,name,version,template,created_at)
  VALUES (NEW.team_id,NEW.name,1,NEW.template,NEW.created_at);
  RETURN NEW;
END $$;
CREATE TRIGGER prompt_versions_initialize AFTER INSERT ON prompt_templates
FOR EACH ROW EXECUTE FUNCTION initialize_prompt_version();
CREATE FUNCTION reject_prompt_version_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Prompt versions are immutable';
END $$;
CREATE TRIGGER prompt_versions_immutable BEFORE UPDATE ON prompt_versions
FOR EACH ROW EXECUTE FUNCTION reject_prompt_version_update();
COMMIT;
