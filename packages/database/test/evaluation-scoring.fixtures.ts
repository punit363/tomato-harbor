import { randomUUID } from "node:crypto";
import {
  getRefundEvaluationDataset,
  refundEvaluationPrompt,
  type EvaluationDefinition,
  type EvaluationScoreRow,
} from "@tomato/contracts";

export const scoringFixture = async (matrix = false) => {
  const data = await getRefundEvaluationDataset();
  const definition: EvaluationDefinition = {
    request: {
      idempotencyKey: randomUUID(),
      datasetId: "refund-resolution",
      datasetVersion: 1,
      promptName: "refund",
      promptVersions: matrix ? [1, 2] : [1],
      targets: matrix
        ? [
            { provider: "openai", model: "synthetic-openai" },
            { provider: "gemini", model: "synthetic-gemini" },
          ]
        : [{ provider: "openai", model: "synthetic-openai" }],
      maxOutputTokens: 128,
    },
    datasetFingerprint: data.fingerprint,
    prompts: (matrix ? [1, 2] : [1]).map((version) => ({
      version,
      template: refundEvaluationPrompt,
    })),
  };
  const rows: EvaluationScoreRow[] = definition.request.promptVersions
    .flatMap((promptVersion) =>
      definition.request.targets.flatMap((target) =>
        data.cases.map((entry) => ({
          caseIndex: 0,
          caseId: entry.id,
          promptVersion,
          ...target,
          status: "succeeded" as const,
          prediction: { ...entry.expected },
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
          durationMs: 100,
          costStatus: "confirmed" as const,
          costNanorupees: "10",
          pricingVersion: "synthetic-pricing",
          errorCode: null,
          requestId: randomUUID(),
        })),
      ),
    )
    .map((row, caseIndex) => ({ ...row, caseIndex }));

  return { data, definition, rows };
};
