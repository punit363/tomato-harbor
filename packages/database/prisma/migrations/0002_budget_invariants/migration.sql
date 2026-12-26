-- Handwritten invariants supplement the generated additive Prisma migration.
ALTER TABLE team_budgets ADD CONSTRAINT team_budgets_nonnegative
  CHECK ((token_limit IS NULL OR token_limit >= 0) AND (nanorupee_limit IS NULL OR nanorupee_limit >= 0));
ALTER TABLE budget_accounts ADD CONSTRAINT budget_accounts_nonnegative
  CHECK (spent_tokens >= 0 AND spent_nanorupees >= 0 AND held_tokens >= 0 AND held_nanorupees >= 0);
ALTER TABLE budget_accounts ADD CONSTRAINT budget_accounts_month_start
  CHECK (EXTRACT(DAY FROM period_start) = 1);
ALTER TABLE budget_reservations ADD CONSTRAINT budget_reservations_valid
  CHECK (tokens >= 0 AND nanorupees >= 0 AND state IN ('reserved', 'uncertain', 'settled', 'released')
    AND fingerprint ~ '^[a-f0-9]{64}$' AND pricing_version ~ '^pricing-v1-[a-f0-9]{64}$'
    AND jsonb_typeof(pricing_snapshot) = 'object'
    AND pricing_snapshot ? 'version' AND pricing_snapshot->>'version' IS NOT NULL
    AND pricing_snapshot->>'version' = pricing_version);
ALTER TABLE budget_settlements ADD CONSTRAINT budget_settlements_nonnegative
  CHECK (tokens >= 0 AND nanorupees >= 0);
