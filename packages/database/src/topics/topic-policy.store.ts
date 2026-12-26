import { topicPolicySchema } from "@tomato/contracts";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import {
  TopicPolicyError,
  type TopicPolicyStore,
  type TopicPolicyView,
} from "./topic-policy.types.js";

const assertTeam = (teamId: string) => {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(teamId))
    throw new TopicPolicyError("invalid_topic_policy");
};

const transaction = <T>(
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

const view = (
  teamId: string,
  saved: { revision: number; config: unknown; updatedAt: Date } | null,
): TopicPolicyView => ({
  teamId,
  revision: saved?.revision ?? 0,
  topics: saved ? topicPolicySchema.parse(saved.config).topics : [],
  updatedAt: saved?.updatedAt.toISOString() ?? null,
});

export const createTopicPolicyStore = (db: PrismaClient): TopicPolicyStore => ({
  get: async (teamId) => {
    assertTeam(teamId);

    return transaction(db, async (tx) => {
      const team = await tx.team.findFirst({
        where: { id: teamId, active: true },
        select: { topicPolicy: true },
      });

      return team ? view(teamId, team.topicPolicy) : undefined;
    });
  },

  configure: async (teamId, expectedRevision, topics) => {
    assertTeam(teamId);

    const config = topicPolicySchema.safeParse({ schemaVersion: 1, topics });

    if (
      !config.success ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= 2147483647
    )
      throw new TopicPolicyError("invalid_topic_policy");

    return transaction(db, async (tx) => {
      const teams = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active FOR UPDATE`;

      if (!teams.length) return undefined;

      const current = await tx.teamTopicPolicy.findUnique({
        where: { teamId },
      });

      if ((current?.revision ?? 0) !== expectedRevision)
        throw new TopicPolicyError("topics_revision_conflict");

      const data = {
        revision: expectedRevision + 1,
        config: config.data as Prisma.InputJsonObject,
      };
      const saved = await tx.teamTopicPolicy.upsert({
        where: { teamId },
        create: { teamId, ...data },
        update: data,
      });

      return view(teamId, saved);
    });
  },
});
