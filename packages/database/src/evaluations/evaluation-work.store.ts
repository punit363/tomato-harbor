import { randomUUID } from "node:crypto";
import { evaluationDefinitionSchema } from "@tomato/contracts";
import type { PrismaClient, Prisma } from "../generated/prisma/client.js";
import type { KeyMaterial } from "../identity.js";
import { vectorTransaction } from "../vectors/vector.persistence.js";
import {
  lockEvaluationLease,
  revokeEvaluationKey,
} from "./evaluation.persistence.js";

const interrupt = async (tx: Prisma.TransactionClient, id: string) => {
  await tx.evaluationCaseResult.updateMany({
    where: { runId: id, status: "running" },
    data: {
      status: "uncertain",
      costStatus: "unknown",
      errorCode: "interrupted_unknown",
      finishedAt: new Date(),
    },
  });
};

export const createEvaluationWorkStore = (db: PrismaClient) => ({
  dispatchable: async () =>
    vectorTransaction(
      db,
      async (tx) =>
        tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM evaluation_runs WHERE (status = 'queued' OR (status = 'running' AND lease_until < clock_timestamp())) AND (notified_at IS NULL OR notified_at < clock_timestamp() - interval '30 seconds') ORDER BY created_at LIMIT 20`,
    ),

  notified: async (id: string) =>
    vectorTransaction(db, async (tx) => {
      await tx.evaluationRun.updateMany({
        where: { id, status: { in: ["queued", "running"] } },
        data: { notifiedAt: new Date() },
      });
    }),

  claim: async (id: string, key: KeyMaterial) =>
    vectorTransaction(db, async (tx) => {
      const candidate = await tx.evaluationRun.findUnique({
        where: { id },
        select: { teamId: true },
      });

      if (!candidate) return undefined;

      // Match the team -> owned-record lock order used by normal identity and prompt writes.
      await tx.$queryRaw`SELECT id FROM teams WHERE id = ${candidate.teamId}::uuid FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM evaluation_runs WHERE id = ${id}::uuid FOR UPDATE`;

      const run = await tx.evaluationRun.findUniqueOrThrow({
        where: { id },
        include: { team: true, creatorKey: true },
      });
      const [clock] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`;
      const now = clock!.now;

      if (
        !["queued", "running"].includes(run.status) ||
        (run.status === "running" && run.leaseUntil! > now)
      )
        return undefined;

      await revokeEvaluationKey(tx, run);
      await interrupt(tx, id);

      if (
        !run.team.active ||
        run.creatorKey.revokedAt ||
        now.getTime() - run.createdAt.getTime() > 86_400_000 ||
        (run.startedAt !== null &&
          now.getTime() - run.startedAt.getTime() >= 1_800_000)
      ) {
        await tx.evaluationCaseResult.updateMany({
          where: { runId: id, status: "pending" },
          data: {
            status: "failed",
            costStatus: "confirmed",
            costNanorupees: 0n,
            errorCode:
              run.startedAt !== null &&
              now.getTime() - run.startedAt.getTime() >= 1_800_000
                ? "run_deadline"
                : "team_unavailable",
            finishedAt: now,
          },
        });
        await tx.evaluationRun.update({
          where: { id },
          data: {
            status: "failed",
            leaseToken: null,
            leaseUntil: null,
            finishedAt: now,
          },
        });

        return undefined;
      }

      const issued = await tx.apiKey.create({
        data: { ...key, teamId: run.teamId, rpm: 30 },
      });
      const token = randomUUID();

      await tx.evaluationRun.update({
        where: { id },
        data: {
          status: "running",
          workerKeyId: issued.id,
          leaseToken: token,
          leaseUntil: new Date(now.getTime() + 120_000),
          startedAt: run.startedAt ?? now,
        },
      });

      return {
        id,
        teamId: run.teamId,
        token,
        definition: evaluationDefinitionSchema.parse(run.definition),
        remainingMs: Math.max(
          1,
          1_800_000 -
            (run.startedAt === null
              ? 0
              : now.getTime() - run.startedAt.getTime()),
        ),
      };
    }),

  heartbeat: async (id: string, token: string) =>
    vectorTransaction(db, async (tx) => {
      const updated =
        await tx.$executeRaw`UPDATE evaluation_runs AS r SET lease_until = clock_timestamp() + interval '120 seconds' WHERE r.id = ${id}::uuid AND r.lease_token = ${token}::uuid AND r.status = 'running' AND r.lease_until > clock_timestamp() AND EXISTS (SELECT 1 FROM teams t WHERE t.id = r.team_id AND t.active) AND EXISTS (SELECT 1 FROM api_keys k WHERE k.id = r.creator_key_id AND k.team_id = r.team_id AND k.revoked_at IS NULL)`;

      return updated === 1;
    }),

  nextCase: async (id: string, token: string) =>
    vectorTransaction(db, async (tx) => {
      if (!(await lockEvaluationLease(tx, id, token))) return undefined;

      const item = await tx.evaluationCaseResult.findFirst({
        where: { runId: id, status: "pending" },
        orderBy: { caseIndex: "asc" },
      });

      if (!item) return undefined;

      await tx.evaluationCaseResult.update({
        where: {
          teamId_runId_caseIndex: {
            teamId: item.teamId,
            runId: id,
            caseIndex: item.caseIndex,
          },
        },
        data: { status: "running" },
      });

      return {
        caseIndex: item.caseIndex,
        caseId: item.caseId,
        promptVersion: item.promptVersion,
        provider: item.provider,
        model: item.model,
      };
    }),

  abandon: async (id: string, token: string) =>
    vectorTransaction(db, async (tx) => {
      if (!(await lockEvaluationLease(tx, id, token))) return;

      const run = await tx.evaluationRun.findUniqueOrThrow({ where: { id } });

      await revokeEvaluationKey(tx, run);
      await tx.evaluationRun.update({
        where: { id },
        data: { leaseUntil: new Date(0), notifiedAt: null },
      });
    }),

  finish: async (id: string, token: string) =>
    vectorTransaction(db, async (tx) => {
      if (!(await lockEvaluationLease(tx, id, token))) return false;

      if (
        await tx.evaluationCaseResult.count({
          where: { runId: id, status: { in: ["pending", "running"] } },
        })
      )
        return false;

      const run = await tx.evaluationRun.findUniqueOrThrow({ where: { id } });
      const errors = await tx.evaluationCaseResult.count({
        where: { runId: id, status: { not: "succeeded" } },
      });

      await revokeEvaluationKey(tx, run);
      await tx.evaluationRun.update({
        where: { id },
        data: {
          status: errors ? "completed_with_errors" : "completed",
          leaseToken: null,
          leaseUntil: null,
          finishedAt: new Date(),
        },
      });

      return true;
    }),

  fail: async (
    id: string,
    token: string,
    errorCode: "dataset_mismatch" | "run_deadline",
  ) =>
    vectorTransaction(db, async (tx) => {
      if (!(await lockEvaluationLease(tx, id, token))) return;

      const run = await tx.evaluationRun.findUniqueOrThrow({ where: { id } });

      await interrupt(tx, id);
      await tx.evaluationCaseResult.updateMany({
        where: { runId: id, status: "pending" },
        data: {
          status: "failed",
          costStatus: "confirmed",
          costNanorupees: 0n,
          errorCode,
          finishedAt: new Date(),
        },
      });
      await revokeEvaluationKey(tx, run);
      await tx.evaluationRun.update({
        where: { id },
        data: {
          status: "failed",
          leaseToken: null,
          leaseUntil: null,
          finishedAt: new Date(),
        },
      });
    }),
});
