import {
  evaluationResultSchema,
  type EvaluationResult,
} from "@tomato/contracts";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { vectorTransaction } from "../vectors/vector.persistence.js";
import { lockEvaluationLease } from "./evaluation.persistence.js";

export const createEvaluationResultsStore = (db: PrismaClient) => ({
  record: async (
    id: string,
    token: string,
    caseIndex: number,
    input: EvaluationResult,
  ) => {
    const result = evaluationResultSchema.parse(input);

    return vectorTransaction(db, async (tx) => {
      if (!(await lockEvaluationLease(tx, id, token))) return false;

      const changed = await tx.evaluationCaseResult.updateMany({
        where: { runId: id, caseIndex, status: "running" },
        data: {
          ...result,
          costNanorupees:
            result.costNanorupees === null
              ? null
              : BigInt(result.costNanorupees),
          prediction: result.prediction ?? Prisma.DbNull,
          usage: result.usage ?? Prisma.DbNull,
          finishedAt: new Date(),
        },
      });

      return changed.count === 1;
    });
  },
});
