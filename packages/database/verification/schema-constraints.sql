-- Component verification inside PostgreSQL. Synthetic fixtures are rolled back.
BEGIN;
DO $$
DECLARE
  tenant uuid;
  key_digest text := replace(gen_random_uuid()::text, '-', '') || repeat('0', 32);
BEGIN
  INSERT INTO teams (name) VALUES ('Schema verification fixture') RETURNING id INTO tenant;
  INSERT INTO api_keys (team_id, digest, prefix, name, rpm)
    VALUES (tenant, key_digest, 'tm_fixture', 'Fixture', 0);
  INSERT INTO api_keys (team_id, digest, prefix, name, rpm)
    VALUES (tenant, replace(gen_random_uuid()::text, '-', '') || repeat('0', 32), 'tm_fixture', 'Unlimited fixture', NULL);

  BEGIN
    INSERT INTO teams (name) VALUES ('  ');
    RAISE EXCEPTION 'Empty team name was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO api_keys (team_id, digest, prefix, name)
      VALUES (tenant, key_digest, 'tm_fixture', 'Duplicate');
    RAISE EXCEPTION 'Duplicate digest was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO api_keys (team_id, digest, prefix, name)
      VALUES (gen_random_uuid(), replace(gen_random_uuid()::text, '-', '') || repeat('0', 32), 'tm_fixture', 'Orphan');
    RAISE EXCEPTION 'Missing team was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO api_keys (team_id, digest, prefix, name)
      VALUES (tenant, 'not-a-digest', 'tm_fixture', 'Malformed');
    RAISE EXCEPTION 'Malformed digest was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO api_keys (team_id, digest, prefix, name, rpm)
      VALUES (tenant, replace(gen_random_uuid()::text, '-', '') || repeat('0', 32), 'tm_fixture', 'Negative', -1);
    RAISE EXCEPTION 'Negative rate limit was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    DELETE FROM teams WHERE id = tenant;
    RAISE EXCEPTION 'Deleting a team with keys was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;
ROLLBACK;
SELECT 'schema constraint checks passed' AS result;
