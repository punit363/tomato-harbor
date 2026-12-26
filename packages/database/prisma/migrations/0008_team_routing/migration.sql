-- CreateTable
CREATE TABLE "team_routing_policies" (
    "team_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_routing_policies_pkey" PRIMARY KEY ("team_id")
);

-- AddForeignKey
ALTER TABLE "team_routing_policies" ADD CONSTRAINT "team_routing_policies_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
