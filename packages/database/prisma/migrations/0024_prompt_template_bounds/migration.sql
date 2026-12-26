BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE prompt_templates ADD CONSTRAINT prompt_template_bounds CHECK (
  name ~ '^[a-z][a-z0-9_-]{0,63}$' AND
  octet_length(template) BETWEEN 1 AND 16384 AND btrim(template) <> ''
);
COMMIT;
