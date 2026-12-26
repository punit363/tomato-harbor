-- CreateTable
CREATE TABLE "embedding_candidates" (
    "team_id" UUID NOT NULL,
    "profile_id" VARCHAR(100) NOT NULL,
    "candidate_id" UUID NOT NULL,
    "embedding" vector(768) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "embedding_candidates_pkey" PRIMARY KEY ("team_id","profile_id","candidate_id")
);

-- AddForeignKey
ALTER TABLE "embedding_candidates" ADD CONSTRAINT "embedding_candidates_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
