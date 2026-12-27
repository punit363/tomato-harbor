-- CreateTable
CREATE TABLE "shadow_comparisons" (
    "request_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "experiment_id" UUID NOT NULL,
    "intent" VARCHAR(32) NOT NULL,
    "primary_provider" VARCHAR(16) NOT NULL,
    "candidate_provider" VARCHAR(16) NOT NULL,
    "primary_ms" DOUBLE PRECISION NOT NULL,
    "candidate_ms" DOUBLE PRECISION,
    "primary_valid" BOOLEAN NOT NULL,
    "candidate_valid" BOOLEAN,
    "candidate_nanorupees" BIGINT,
    "status" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shadow_comparisons_pkey" PRIMARY KEY ("request_id")
);

-- CreateIndex
CREATE INDEX "shadow_comparisons_team_id_experiment_id_created_at_idx" ON "shadow_comparisons"("team_id", "experiment_id", "created_at");
