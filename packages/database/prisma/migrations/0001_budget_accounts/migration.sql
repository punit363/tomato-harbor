-- CreateTable
CREATE TABLE "team_budgets" (
    "team_id" UUID NOT NULL,
    "token_limit" BIGINT,
    "nanorupee_limit" BIGINT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_budgets_pkey" PRIMARY KEY ("team_id")
);

-- CreateTable
CREATE TABLE "budget_accounts" (
    "team_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "spent_tokens" BIGINT NOT NULL DEFAULT 0,
    "spent_nanorupees" BIGINT NOT NULL DEFAULT 0,
    "held_tokens" BIGINT NOT NULL DEFAULT 0,
    "held_nanorupees" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "budget_accounts_pkey" PRIMARY KEY ("team_id","period_start")
);

-- CreateTable
CREATE TABLE "budget_reservations" (
    "team_id" UUID NOT NULL,
    "id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "tokens" BIGINT NOT NULL,
    "nanorupees" BIGINT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'reserved',
    "fingerprint" TEXT NOT NULL,
    "pricing_version" TEXT NOT NULL,
    "pricing_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_reservations_pkey" PRIMARY KEY ("team_id","id")
);

-- CreateTable
CREATE TABLE "budget_settlements" (
    "team_id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "tokens" BIGINT NOT NULL,
    "nanorupees" BIGINT NOT NULL,
    "overrun" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "budget_settlements_pkey" PRIMARY KEY ("team_id","reservation_id")
);

-- CreateIndex
CREATE INDEX "budget_reservations_team_id_period_start_state_idx" ON "budget_reservations"("team_id", "period_start", "state");

-- AddForeignKey
ALTER TABLE "team_budgets" ADD CONSTRAINT "team_budgets_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "budget_accounts" ADD CONSTRAINT "budget_accounts_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "budget_reservations" ADD CONSTRAINT "budget_reservations_team_id_period_start_fkey" FOREIGN KEY ("team_id", "period_start") REFERENCES "budget_accounts"("team_id", "period_start") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "budget_settlements" ADD CONSTRAINT "budget_settlements_team_id_reservation_id_fkey" FOREIGN KEY ("team_id", "reservation_id") REFERENCES "budget_reservations"("team_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
