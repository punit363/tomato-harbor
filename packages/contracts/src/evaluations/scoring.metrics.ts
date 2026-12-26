import { evaluationResultSchema } from "./run.schemas.js";
import type { EvaluationScoreRow } from "./scoring.schemas.js";

const percentile = (sorted: number[], fraction: number) =>
  sorted.length ? sorted[Math.ceil(sorted.length * fraction) - 1]! : null;

export const evaluationMetrics = (
  rows: EvaluationScoreRow[],
  correct: number,
) => {
  const terminal = rows.filter(
    (row) => !["pending", "running"].includes(row.status),
  );
  const durations = terminal
    .flatMap((row) => (row.durationMs === null ? [] : [row.durationMs]))
    .sort((a, b) => a - b);
  const charged = terminal.filter(
    (row) => row.costStatus === "confirmed" && row.costNanorupees !== null,
  );
  const knownCost = charged.reduce(
    (sum, row) => sum + BigInt(row.costNanorupees!),
    0n,
  );
  const costComplete = charged.length === rows.length;
  const usage = terminal.flatMap((row) => {
    const parsed = evaluationResultSchema.shape.usage.safeParse(row.usage);

    return parsed.success && parsed.data ? [parsed.data] : [];
  });
  const sum = (field: "prompt_tokens" | "completion_tokens" | "total_tokens") =>
    usage.reduce((total, item) => total + BigInt(item[field]), 0n).toString();

  return {
    latency: {
      sampleCount: durations.length,
      meanMs: durations.length
        ? durations.reduce((sum, value) => sum + value, 0) / durations.length
        : null,
      p50Ms: percentile(durations, 0.5),
      p95Ms: percentile(durations, 0.95),
      method: "nearest_rank" as const,
    },
    cost: {
      complete: costComplete,
      confirmedCases: charged.length,
      unknownCases: terminal.length - charged.length,
      confirmedNanorupees: knownCost.toString(),
      totalNanorupees: costComplete ? knownCost.toString() : null,
      costPerCorrectNanorupees:
        costComplete && correct > 0
          ? ((knownCost + BigInt(correct) - 1n) / BigInt(correct)).toString()
          : null,
      costPerCorrectRounding: "ceil_nanorupee" as const,
      pricingVersions: [
        ...new Set(
          charged.flatMap((row) =>
            row.pricingVersion ? [row.pricingVersion] : [],
          ),
        ),
      ].sort(),
    },
    finalResponseUsage: {
      sampleCount: usage.length,
      complete: usage.length === rows.length,
      inputTokens: sum("prompt_tokens"),
      outputTokens: sum("completion_tokens"),
      totalTokens: sum("total_tokens"),
      scope: "final_response_only" as const,
    },
  };
};
