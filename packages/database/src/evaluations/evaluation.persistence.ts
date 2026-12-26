import type { Prisma } from "../generated/prisma/client.js";

export const revokeEvaluationKey = async (
  tx: Prisma.TransactionClient,
  run: { teamId: string; workerKeyId: string | null },
) => {
  if (!run.workerKeyId) return;

  await tx.apiKey.updateMany({
    where: { teamId: run.teamId, id: run.workerKeyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

export const lockEvaluationLease = async (
  tx: Prisma.TransactionClient,
  id: string,
  token: string,
) => {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM evaluation_runs WHERE id = ${id}::uuid AND lease_token = ${token}::uuid AND status = 'running' AND lease_until > clock_timestamp() FOR UPDATE`;

  return rows.length > 0;
};
