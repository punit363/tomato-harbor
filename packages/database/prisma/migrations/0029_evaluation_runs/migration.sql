-- CreateTable
CREATE TABLE "evaluation_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "team_id" UUID NOT NULL,
    "creator_key_id" UUID NOT NULL,
    "worker_key_id" UUID,
    "idempotency_key" UUID NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "definition" JSONB NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'queued',
    "lease_token" UUID,
    "lease_until" TIMESTAMPTZ(6),
    "notified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "evaluation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_case_results" (
    "team_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "case_index" INTEGER NOT NULL,
    "case_id" VARCHAR(64) NOT NULL,
    "prompt_version" INTEGER NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "model" VARCHAR(256) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "prediction" JSONB,
    "usage" JSONB,
    "request_id" UUID,
    "duration_ms" INTEGER,
    "cost_status" VARCHAR(20) NOT NULL DEFAULT 'unknown',
    "cost_nanorupees" BIGINT,
    "pricing_version" VARCHAR(128),
    "error_code" VARCHAR(40),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "evaluation_case_results_pkey" PRIMARY KEY ("team_id","run_id","case_index")
);

-- CreateIndex
CREATE INDEX "evaluation_runs_status_lease_until_notified_at_idx" ON "evaluation_runs"("status", "lease_until", "notified_at");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_runs_team_id_idempotency_key_key" ON "evaluation_runs"("team_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_runs_team_id_id_key" ON "evaluation_runs"("team_id", "id");

-- CreateIndex
CREATE INDEX "evaluation_case_results_run_id_status_case_index_idx" ON "evaluation_case_results"("run_id", "status", "case_index");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_team_id_id_key" ON "api_keys"("team_id", "id");

-- AddForeignKey
ALTER TABLE "evaluation_runs" ADD CONSTRAINT "evaluation_runs_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "evaluation_runs" ADD CONSTRAINT "evaluation_runs_team_id_creator_key_id_fkey" FOREIGN KEY ("team_id", "creator_key_id") REFERENCES "api_keys"("team_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "evaluation_runs" ADD CONSTRAINT "evaluation_runs_team_id_worker_key_id_fkey" FOREIGN KEY ("team_id", "worker_key_id") REFERENCES "api_keys"("team_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "evaluation_case_results" ADD CONSTRAINT "evaluation_case_results_team_id_run_id_fkey" FOREIGN KEY ("team_id", "run_id") REFERENCES "evaluation_runs"("team_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
