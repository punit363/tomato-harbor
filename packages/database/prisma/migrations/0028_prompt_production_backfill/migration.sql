BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
-- Serialize initialization with existing version writers, including the previous application release.
LOCK TABLE prompt_versions IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE prompt_production ADD CONSTRAINT prompt_production_bounds CHECK (version > 0 AND revision > 0);
ALTER TABLE prompt_promotions ADD CONSTRAINT prompt_promotions_bounds CHECK (
  version > 0 AND revision > 0 AND (previous_version IS NULL OR previous_version > 0)
);
INSERT INTO prompt_production(team_id,name,version,revision,updated_at)
SELECT team_id,name,1,1,created_at FROM prompt_versions WHERE version = 1;
INSERT INTO prompt_promotions(team_id,name,revision,version,previous_version,changed_at)
SELECT team_id,name,1,1,NULL,created_at FROM prompt_versions WHERE version = 1;
-- Keep v1 creation atomic even while an older gateway release is still writing versions.
CREATE FUNCTION initialize_prompt_production() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version = 1 THEN
    INSERT INTO public.prompt_production(team_id,name,version,revision,updated_at)
    VALUES (NEW.team_id,NEW.name,1,1,NEW.created_at);
    INSERT INTO public.prompt_promotions(team_id,name,revision,version,previous_version,changed_at)
    VALUES (NEW.team_id,NEW.name,1,1,NULL,NEW.created_at);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER prompt_production_initialize AFTER INSERT ON prompt_versions
FOR EACH ROW EXECUTE FUNCTION initialize_prompt_production();
CREATE FUNCTION reject_prompt_promotion_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Prompt promotion history is immutable';
END $$;
CREATE TRIGGER prompt_promotions_immutable BEFORE UPDATE ON prompt_promotions
FOR EACH ROW EXECUTE FUNCTION reject_prompt_promotion_update();
COMMIT;
