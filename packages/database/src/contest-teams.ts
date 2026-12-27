import type { TopicPolicy } from "@tomato/contracts";
import type { PrismaClient } from "./generated/prisma/client.js";
import type { KeyMaterial } from "./identity.js";

export interface ContestTeamStore {
  create(input: {
    key: KeyMaterial;
    topicPolicy: TopicPolicy;
    allocation: bigint;
    totalBudget: bigint;
    maxTeams: number;
  }): Promise<boolean>;
}

export const createContestTeamStore = (db: PrismaClient): ContestTeamStore => ({
  create: async ({ key, topicPolicy, allocation, totalBudget, maxTeams }) =>
    db.$transaction(
      async (tx) => {
        // Serialize enrollment across gateway replicas, including the first team.
        await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
        await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(154781505, 1)`;

        const totals = await tx.team.aggregate({
          where: { contestExpiresAt: { not: null } },
          _count: true,
          _sum: { contestAllocationNanorupees: true },
        });

        if (
          totals._count >= maxTeams ||
          (totals._sum.contestAllocationNanorupees ?? 0n) + allocation >
            totalBudget
        )
          return false;

        // End the key's lifetime before it can cross into the next budget period.
        const [window] = await tx.$queryRaw<{ expires: Date }[]>`
          SELECT LEAST(
            now() + interval '24 hours',
            (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month')
              AT TIME ZONE 'UTC'
          ) AS expires`;

        await tx.team.create({
          data: {
            name: "Contest evaluation",
            contestExpiresAt: window!.expires,
            contestAllocationNanorupees: allocation,
            keys: { create: key },
            budget: { create: { nanorupeeLimit: allocation } },
            topicPolicy: { create: { revision: 1, config: topicPolicy } },
          },
          select: { id: true },
        });

        return true;
      },
      { maxWait: 2_000, timeout: 5_000, isolationLevel: "ReadCommitted" },
    ),
});
