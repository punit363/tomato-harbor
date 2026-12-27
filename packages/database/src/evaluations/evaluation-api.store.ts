import { createHash } from "node:crypto";
import {
  compilePrompt,
  scoreEvaluationRun,
  renderPrompt,
  evaluationVariables,
  PromptTemplateError,
  evaluationDefinitionSchema,
  evaluationRunInputSchema,
  getRefundEvaluationDataset,
  type EvaluationRunInput,
} from "@tomato/contracts";
import type {
  PrismaClient,
  EvaluationRun,
} from "../generated/prisma/client.js";
import { vectorTransaction } from "../vectors/vector.persistence.js";

const metadata = (row: EvaluationRun) => {
  const definition = evaluationDefinitionSchema.parse(row.definition);

  return {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    ...definition.request,
    datasetFingerprint: definition.datasetFingerprint,
  };
};

export const createEvaluationApiStore = (db: PrismaClient) => ({
  create: async (
    teamId: string,
    creatorKeyId: string,
    raw: EvaluationRunInput,
  ) => {
    const input = evaluationRunInputSchema.parse(raw);
    const dataset = await getRefundEvaluationDataset();

    return vectorTransaction(db, async (tx) => {
      const teams = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active FOR UPDATE`;

      if (!teams.length) return "team_unavailable" as const;

      const key = await tx.apiKey.findFirst({
        where: { teamId, id: creatorKeyId, revokedAt: null },
      });

      if (!key) return "team_unavailable" as const;

      const prompts = [];

      for (const version of input.promptVersions) {
        const prompt = await tx.promptVersion.findUnique({
          where: {
            teamId_name_version: { teamId, name: input.promptName, version },
          },
        });

        if (!prompt) return "missing_prompt" as const;

        const names = compilePrompt(prompt.template).variables;

        if (
          names.length !== 3 ||
          ["issue", "order_context", "refund_policy"].some(
            (name) => !names.includes(name),
          )
        )
          return "invalid_prompt" as const;

        try {
          for (const entry of dataset.cases)
            renderPrompt(
              prompt.template,
              evaluationVariables(entry, dataset.policy),
            );
        } catch (error) {
          if (error instanceof PromptTemplateError)
            return "invalid_prompt" as const;

          throw error;
        }

        prompts.push({ version, template: prompt.template });
      }

      const definition = evaluationDefinitionSchema.parse({
        request: input,
        datasetFingerprint: dataset.fingerprint,
        prompts,
      });
      const fingerprint = createHash("sha256")
        .update(JSON.stringify(definition))
        .digest("hex");
      const old = await tx.evaluationRun.findUnique({
        where: {
          teamId_idempotencyKey: {
            teamId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });

      if (old)
        return old.fingerprint === fingerprint
          ? { id: old.id, created: false }
          : ("conflict" as const);

      if (
        (await tx.evaluationRun.count({
          where: { teamId, status: { in: ["queued", "running"] } },
        })) >= 2
      )
        return "limited" as const;

      const run = await tx.evaluationRun.create({
        data: {
          teamId,
          creatorKeyId,
          idempotencyKey: input.idempotencyKey,
          fingerprint,
          definition,
        },
      });
      const cases = input.promptVersions.flatMap((promptVersion) =>
        input.targets.flatMap((target) =>
          dataset.cases.map((entry) => ({
            teamId,
            runId: run.id,
            caseId: entry.id,
            promptVersion,
            ...target,
          })),
        ),
      );

      await tx.evaluationCaseResult.createMany({
        data: cases.map((entry, caseIndex) => ({ ...entry, caseIndex })),
      });

      return { id: run.id, created: true };
    });
  },

  get: async (teamId: string, id: string) =>
    vectorTransaction(db, async (tx) => {
      const run = await tx.evaluationRun.findFirst({
        where: { id, teamId, team: { active: true } },
      });

      if (!run) return undefined;

      const groups = await tx.evaluationCaseResult.groupBy({
        by: ["status"],
        where: { runId: id, teamId },
        _count: true,
      });
      const progress = Object.fromEntries(
        groups.map((group) => [group.status, group._count]),
      );

      return {
        ...metadata(run),
        progress,
        totalCases: groups.reduce((sum, group) => sum + group._count, 0),
      };
    }),

  report: async (teamId: string, id: string) => {
    const snapshot = await vectorTransaction(db, async (tx) => {
      await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`;

      const run = await tx.evaluationRun.findFirst({
        where: { id, teamId, team: { active: true } },
        select: { definition: true, status: true },
      });

      if (!run) return undefined;

      const rows = await tx.evaluationCaseResult.findMany({
        where: { runId: id, teamId },
        orderBy: { caseIndex: "asc" },
        take: 201,
      });

      return {
        run,
        rows: rows.map((row) => ({
          ...row,
          costNanorupees: row.costNanorupees?.toString() ?? null,
        })),
      };
    });

    if (!snapshot) return undefined;

    return {
      runId: id,
      ...(await scoreEvaluationRun(
        snapshot.run.definition,
        snapshot.rows,
        snapshot.run.status,
      )),
    };
  },

  list: async (teamId: string, after?: string) =>
    vectorTransaction(db, async (tx) => {
      const rows = await tx.evaluationRun.findMany({
        where: {
          teamId,
          team: { active: true },
          ...(after ? { id: { gt: after } } : {}),
        },
        orderBy: { id: "asc" },
        take: 51,
      });

      return {
        items: rows.slice(0, 50).map(metadata),
        next: rows.length > 50 ? rows[49]!.id : null,
      };
    }),

  results: async (teamId: string, runId: string, after?: number) =>
    vectorTransaction(db, async (tx) => {
      const run = await tx.evaluationRun.findFirst({
        where: { id: runId, teamId, team: { active: true } },
        select: { id: true },
      });

      if (!run) return undefined;

      const rows = await tx.evaluationCaseResult.findMany({
        where: {
          teamId,
          runId,
          ...(after !== undefined ? { caseIndex: { gt: after } } : {}),
        },
        orderBy: { caseIndex: "asc" },
        take: 51,
      });

      return {
        items: rows.slice(0, 50).map((row) => ({
          ...row,
          costNanorupees: row.costNanorupees?.toString() ?? null,
        })),
        next: rows.length > 50 ? rows[49]!.caseIndex : null,
      };
    }),
});

export type EvaluationApiStore = ReturnType<typeof createEvaluationApiStore>;
