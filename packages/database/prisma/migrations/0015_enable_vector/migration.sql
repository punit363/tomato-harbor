-- Required by migrations as well as the development container's first-run init.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'vector' AND n.nspname <> 'public'
  ) THEN
    RAISE EXCEPTION 'The vector extension must be installed in public';
  END IF;
END $$;
