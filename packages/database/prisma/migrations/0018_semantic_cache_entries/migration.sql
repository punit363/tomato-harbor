-- CreateTable
CREATE TABLE "semantic_cache_entries" (
    "team_id" UUID NOT NULL,
    "profile_id" VARCHAR(100) NOT NULL,
    "candidate_id" UUID NOT NULL,
    "context_hash" CHAR(64) NOT NULL,
    "intent" VARCHAR(32) NOT NULL,
    "model" VARCHAR(256) NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "semantic_cache_entries_pkey" PRIMARY KEY ("team_id","profile_id","candidate_id")
);

-- CreateIndex
CREATE INDEX "semantic_cache_scope_expiry_idx" ON "semantic_cache_entries"("team_id", "profile_id", "context_hash", "intent", "expires_at");

-- CreateIndex
CREATE INDEX "semantic_cache_entries_expires_at_idx" ON "semantic_cache_entries"("expires_at");

-- AddForeignKey
ALTER TABLE "semantic_cache_entries" ADD CONSTRAINT "semantic_cache_entries_team_id_profile_id_candidate_id_fkey" FOREIGN KEY ("team_id", "profile_id", "candidate_id") REFERENCES "embedding_candidates"("team_id", "profile_id", "candidate_id") ON DELETE CASCADE ON UPDATE NO ACTION;
