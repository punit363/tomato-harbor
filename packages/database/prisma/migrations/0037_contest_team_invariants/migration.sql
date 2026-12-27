ALTER TABLE "teams" ADD CONSTRAINT "contest_team_allocation_valid" CHECK (
  ("contest_expires_at" IS NULL AND "contest_allocation_nanorupees" IS NULL)
  OR (
    "contest_expires_at" IS NOT NULL
    AND "contest_allocation_nanorupees" IS NOT NULL
    AND "contest_allocation_nanorupees" >= 0
  )
);
