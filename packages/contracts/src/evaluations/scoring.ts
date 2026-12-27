import { evaluationDefinitionSchema } from "./run.schemas.js";
import { getRefundEvaluationDataset } from "./refund-dataset.js";
import { evaluationMetrics } from "./scoring.metrics.js";
import {
  evaluationScoreFields,
  evaluationScoreRowSchema,
  safeEvaluationPrediction,
} from "./scoring.schemas.js";

export const evaluationScorerVersion = "refund-exact-v1";

const invalidReport = (): never => {
  throw new Error("Evaluation scoring data unavailable");
};

export const scoreEvaluationRun = async (
  rawDefinition: unknown,
  rawRows: unknown,
  status: string,
) => {
  const definition = evaluationDefinitionSchema.safeParse(rawDefinition);
  const dataset = await getRefundEvaluationDataset();

  if (
    !definition.success ||
    definition.data.datasetFingerprint !== dataset.fingerprint ||
    ![
      "queued",
      "running",
      "completed",
      "completed_with_errors",
      "failed",
    ].includes(status)
  )
    return invalidReport();

  const parsedRows = evaluationScoreRowSchema
    .array()
    .max(200)
    .safeParse(rawRows);

  if (!parsedRows.success) return invalidReport();

  const request = definition.data.request;
  const slots = request.promptVersions.flatMap((promptVersion) =>
    request.targets.flatMap((target) =>
      dataset.cases.map((entry) => ({ promptVersion, ...target, entry })),
    ),
  );
  const rows = parsedRows.data;

  if (
    rows.length !== slots.length ||
    new Set(rows.map((row) => row.caseIndex)).size !== rows.length
  )
    return invalidReport();

  rows.sort((a, b) => a.caseIndex - b.caseIndex);

  for (const row of rows) {
    const slot = slots[row.caseIndex];

    if (
      !slot ||
      slot.entry.id !== row.caseId ||
      slot.promptVersion !== row.promptVersion ||
      slot.provider !== row.provider ||
      slot.model !== row.model ||
      (row.costStatus === "confirmed") !== (row.costNanorupees !== null)
    )
      return invalidReport();
  }

  const cases = rows.map((row) => {
    const expected = slots[row.caseIndex]!.entry.expected;
    const terminal = row.status !== "pending" && row.status !== "running";
    const prediction =
      row.status === "succeeded"
        ? safeEvaluationPrediction(row.prediction)
        : null;
    const matches = Object.fromEntries(
      evaluationScoreFields.map((field) => [
        field,
        prediction !== null && prediction[field] === expected[field],
      ]),
    ) as Record<(typeof evaluationScoreFields)[number], boolean>;
    const mismatchedFields = prediction
      ? evaluationScoreFields.filter((field) => !matches[field])
      : [];
    const outcome = !terminal
      ? "unscored"
      : row.status === "failed"
        ? "failed"
        : row.status === "uncertain"
          ? "uncertain"
          : !prediction
            ? "invalid_prediction"
            : mismatchedFields.length
              ? "mismatch"
              : "correct";

    return {
      caseIndex: row.caseIndex,
      caseId: row.caseId,
      promptVersion: row.promptVersion,
      provider: row.provider,
      model: row.model,
      category: slots[row.caseIndex]!.entry.category,
      language: slots[row.caseIndex]!.entry.language,
      status: row.status,
      outcome,
      correct: outcome === "correct",
      matches,
      mismatchedFields,
      expected,
      prediction,
      errorCode: row.errorCode,
      requestId: row.requestId,
    };
  });
  const groups = request.promptVersions.flatMap((promptVersion) =>
    request.targets.map((target) => {
      const groupCases = cases.filter(
        (entry) =>
          entry.promptVersion === promptVersion &&
          entry.provider === target.provider &&
          entry.model === target.model,
      );
      const groupRows = rows.filter(
        (entry) =>
          entry.promptVersion === promptVersion &&
          entry.provider === target.provider &&
          entry.model === target.model,
      );
      const terminalCases = groupCases.filter(
        (entry) => entry.outcome !== "unscored",
      );
      const correct = groupCases.filter((entry) => entry.correct).length;
      const complete = terminalCases.length === groupCases.length;
      const fieldCorrect = Object.fromEntries(
        evaluationScoreFields.map((field) => [
          field,
          groupCases.filter((entry) => entry.matches[field]).length,
        ]),
      );

      return {
        promptVersion,
        ...target,
        expectedCases: groupCases.length,
        terminalCases: terminalCases.length,
        complete,
        correct,
        incorrect: terminalCases.length - correct,
        failed: groupCases.filter((entry) => entry.outcome === "failed").length,
        uncertain: groupCases.filter((entry) => entry.outcome === "uncertain")
          .length,
        invalidPredictions: groupCases.filter(
          (entry) => entry.outcome === "invalid_prediction",
        ).length,
        pending: groupCases.filter((entry) => entry.status === "pending")
          .length,
        running: groupCases.filter((entry) => entry.status === "running")
          .length,
        accuracy: complete ? correct / groupCases.length : null,
        observedAccuracy: terminalCases.length
          ? correct / terminalCases.length
          : null,
        fieldCorrect,
        fieldAccuracy: complete
          ? Object.fromEntries(
              evaluationScoreFields.map((field) => [
                field,
                fieldCorrect[field]! / groupCases.length,
              ]),
            )
          : null,
        ...evaluationMetrics(groupRows, correct),
      };
    }),
  );
  const complete =
    groups.every((group) => group.complete) &&
    ["completed", "completed_with_errors", "failed"].includes(status);

  return {
    scorerVersion: evaluationScorerVersion,
    dataset: {
      id: dataset.id,
      version: dataset.version,
      fingerprint: dataset.fingerprint,
      policyVersion: dataset.policyVersion,
    },
    promptName: request.promptName,
    status,
    complete,
    expectedCases: rows.length,
    terminalCases: groups.reduce((sum, group) => sum + group.terminalCases, 0),
    correct: cases.filter((entry) => entry.correct).length,
    accuracy: complete
      ? cases.filter((entry) => entry.correct).length / cases.length
      : null,
    accuracyDefinition: "exact_four_fields_over_all_planned_cases" as const,
    groups,
    cases,
  };
};

export type EvaluationScoreReport = Awaited<
  ReturnType<typeof scoreEvaluationRun>
>;
