import { routingConfigurationSchema } from "@tomato/contracts";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import {
  RoutingPolicyError,
  type RoutingStore,
  type RoutingView,
} from "./routing.types.js";
import {
  assertRoutingTeam,
  routingTransaction,
} from "./routing.transaction.js";
import { readRoutingLatencies } from "./routing-latency.js";

const view = (
  teamId: string,
  saved: { revision: number; config: unknown; updatedAt: Date } | null,
): RoutingView => ({
  teamId,
  revision: saved?.revision ?? 0,
  config: saved ? routingConfigurationSchema.parse(saved.config) : null,
  updatedAt: saved?.updatedAt.toISOString() ?? null,
});

export const createRoutingStore = (db: PrismaClient): RoutingStore => ({
  get: async (teamId) => {
    assertRoutingTeam(teamId);

    return routingTransaction(db, async (tx) => {
      const team = await tx.team.findFirst({
        where: { id: teamId, active: true },
        select: { routingPolicy: true },
      });

      return team ? view(teamId, team.routingPolicy) : undefined;
    });
  },

  configure: async (teamId, expectedRevision, input) => {
    assertRoutingTeam(teamId);

    const parsed = routingConfigurationSchema.safeParse(input);

    if (
      !parsed.success ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= 2147483647
    ) {
      throw new RoutingPolicyError("invalid_routing_configuration");
    }

    return routingTransaction(db, async (tx) => {
      const teams = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active FOR UPDATE`;

      if (!teams.length) return undefined;

      const existing = await tx.teamRoutingPolicy.findUnique({
        where: { teamId },
      });

      if ((existing?.revision ?? 0) !== expectedRevision) {
        throw new RoutingPolicyError("routing_revision_conflict");
      }

      const data = {
        revision: expectedRevision + 1,
        config: parsed.data as Prisma.InputJsonObject,
      };
      const saved = await tx.teamRoutingPolicy.upsert({
        where: { teamId },
        create: { teamId, ...data },
        update: data,
      });

      return view(teamId, saved);
    });
  },

  latencies: (targets) => readRoutingLatencies(db, targets),
});
