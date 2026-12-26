-- CreateTable
CREATE TABLE "prompt_production" (
    "team_id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_production_pkey" PRIMARY KEY ("team_id","name")
);

-- CreateTable
CREATE TABLE "prompt_promotions" (
    "team_id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "previous_version" INTEGER,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_promotions_pkey" PRIMARY KEY ("team_id","name","revision")
);

-- AddForeignKey
ALTER TABLE "prompt_production" ADD CONSTRAINT "prompt_production_team_id_name_version_fkey" FOREIGN KEY ("team_id", "name", "version") REFERENCES "prompt_versions"("team_id", "name", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "prompt_promotions" ADD CONSTRAINT "prompt_promotions_team_id_name_version_fkey" FOREIGN KEY ("team_id", "name", "version") REFERENCES "prompt_versions"("team_id", "name", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;
