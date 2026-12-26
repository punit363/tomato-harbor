-- CreateTable
CREATE TABLE "prompt_versions" (
    "team_id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "template" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_versions_pkey" PRIMARY KEY ("team_id","name","version")
);

-- AddForeignKey
ALTER TABLE "prompt_versions" ADD CONSTRAINT "prompt_versions_team_id_name_fkey" FOREIGN KEY ("team_id", "name") REFERENCES "prompt_templates"("team_id", "name") ON DELETE RESTRICT ON UPDATE NO ACTION;
