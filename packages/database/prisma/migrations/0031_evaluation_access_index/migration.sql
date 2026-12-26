-- CreateIndex
CREATE UNIQUE INDEX "evaluation_runs_team_id_worker_key_id_key" ON "evaluation_runs"("team_id", "worker_key_id");
