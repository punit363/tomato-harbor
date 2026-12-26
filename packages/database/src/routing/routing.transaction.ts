import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { RoutingPolicyError } from "./routing.types.js";

export const assertRoutingTeam = (teamId: string) => {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(teamId)) {
    throw new RoutingPolicyError("invalid_routing_configuration");
  }
};

export const routingTransaction = <T>(
  db: PrismaClient,
  action: (tx: Prisma.TransactionClient) => Promise<T>,
) =>
  db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;

      return action(tx);
    },
    { maxWait: 2000, timeout: 8000 },
  );
