import { Router } from "express";
import { getRefundEvaluationDataset } from "@tomato/contracts";
import type { EvaluationApiStore } from "@tomato/database";
import type { LLMProvider } from "../providers/provider.types.js";
import { evaluationRunsController } from "../controllers/evaluation-runs.controller.js";

export const createEvaluationRunsRouter = (
  store: EvaluationApiStore | undefined,
  providers: readonly LLMProvider[],
) => {
  const router = Router();

  router.get("/evaluation-datasets", async (_request, reply) => {
    const data = await getRefundEvaluationDataset();

    reply.header("cache-control", "no-store").json({
      items: [
        {
          id: data.id,
          version: data.version,
          fingerprint: data.fingerprint,
          caseCount: data.cases.length,
          variables: ["issue", "order_context", "refund_policy"],
        },
      ],
    });
  });

  router.get(
    "/evaluation-datasets/:datasetId/:version",
    async (request, reply) => {
      if (
        request.params.datasetId !== "refund-resolution" ||
        request.params.version !== "1"
      ) {
        reply
          .status(404)
          .json({ error: { code: "evaluation_dataset_not_found" } });

        return;
      }

      reply
        .header("cache-control", "no-store")
        .json(await getRefundEvaluationDataset());
    },
  );

  router.post(
    "/evaluations",
    evaluationRunsController("create", store, providers),
  );
  router.get(
    "/evaluations",
    evaluationRunsController("list", store, providers),
  );
  router.get(
    "/evaluations/:runId",
    evaluationRunsController("get", store, providers),
  );
  router.get(
    "/evaluations/:runId/report",
    evaluationRunsController("report", store, providers),
  );

  router.get(
    "/evaluations/:runId/results",
    evaluationRunsController("results", store, providers),
  );

  return router;
};

export const createAdminEvaluationReadsRouter = (
  store?: EvaluationApiStore,
) => {
  const router = Router({ mergeParams: true });

  router.get("/", evaluationRunsController("list", store, [], "admin"));
  router.get(
    "/:runId/report",
    evaluationRunsController("report", store, [], "admin"),
  );

  return router;
};
