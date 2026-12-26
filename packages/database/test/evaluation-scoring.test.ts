import assert from "node:assert/strict";
import { test } from "node:test";
import {
  scoreEvaluationRun,
  type EvaluationPrediction,
} from "@tomato/contracts";
import { scoringFixture } from "./evaluation-scoring.fixtures.js";

test("exact scoring reconstructs all four groups without depending on row order", async () => {
  const f = await scoringFixture(true);
  const report = await scoreEvaluationRun(
    f.definition,
    [...f.rows].reverse(),
    "completed",
  );

  assert.equal(report.scorerVersion, "refund-exact-v1");
  assert.equal(report.complete, true);
  assert.equal(report.accuracy, 1);
  assert.equal(report.groups.length, 4);
  assert.equal(report.expectedCases, 96);
  assert.ok(
    report.groups.every(
      (group) => group.correct === 24 && group.accuracy === 1,
    ),
  );
  assert.equal(report.groups[0]!.cost.totalNanorupees, "240");
  assert.equal(report.groups[0]!.cost.costPerCorrectNanorupees, "10");
  assert.equal(report.groups[0]!.finalResponseUsage.totalTokens, "288");
});

test("every field is required and exact integer paise differences are incorrect", async () => {
  const f = await scoringFixture();
  const changes = [
    { decision: "deny" },
    { refundPaise: 20001 },
    { reasonCode: "wrong_item" },
    { nextTool: "issue_refund" },
  ];

  for (const change of changes) {
    f.rows[0]!.prediction = { ...f.data.cases[0]!.expected, ...change };

    const report = await scoreEvaluationRun(f.definition, f.rows, "completed");

    assert.equal(report.correct, 23);
    assert.equal(report.accuracy, 23 / 24);
    assert.deepEqual(report.cases[0]!.mismatchedFields, Object.keys(change));
  }

  f.rows[0]!.prediction = {
    ...f.data.cases[0]!.expected,
    private: "private@example.test",
  };

  const invalid = await scoreEvaluationRun(f.definition, f.rows, "completed");

  assert.equal(invalid.cases[0]!.outcome, "invalid_prediction");
  assert.equal(invalid.cases[0]!.prediction, null);
  assert.equal(JSON.stringify(invalid).includes("private@example.test"), false);
});

test("failures and unknown work retain the full denominator and incomplete accuracy stays provisional", async () => {
  const f = await scoringFixture();

  f.rows[0] = {
    ...f.rows[0]!,
    status: "failed",
    prediction: null,
    errorCode: "gateway_rejected",
  };
  f.rows[1] = {
    ...f.rows[1]!,
    status: "uncertain",
    prediction: null,
    errorCode: "interrupted_unknown",
    costStatus: "unknown",
    costNanorupees: null,
    durationMs: null,
    usage: null,
  };

  const report = await scoreEvaluationRun(
    f.definition,
    f.rows,
    "completed_with_errors",
  );

  assert.equal(report.accuracy, 22 / 24);
  assert.equal(report.groups[0]!.failed, 1);
  assert.equal(report.groups[0]!.uncertain, 1);
  assert.equal(report.groups[0]!.cost.complete, false);
  assert.equal(report.groups[0]!.cost.totalNanorupees, null);
  assert.equal(report.groups[0]!.cost.confirmedNanorupees, "230");
  assert.equal(report.groups[0]!.cost.costPerCorrectNanorupees, null);
  assert.equal(report.groups[0]!.latency.sampleCount, 23);
  assert.equal(report.groups[0]!.finalResponseUsage.sampleCount, 23);

  f.rows[2] = {
    ...f.rows[2]!,
    status: "pending",
    prediction: null,
    durationMs: null,
    usage: null,
    costStatus: "unknown",
    costNanorupees: null,
  };

  const partial = await scoreEvaluationRun(f.definition, f.rows, "running");

  assert.equal(partial.accuracy, null);
  assert.equal(partial.groups[0]!.accuracy, null);
  assert.equal(partial.groups[0]!.observedAccuracy, 21 / 23);
  assert.equal(partial.complete, false);
});

test("metrics use nearest-rank latency, exact large integer sums and explicit zero denominators", async () => {
  const f = await scoringFixture();

  f.rows.forEach((row, index) => {
    row.durationMs = index + 1;
    row.costNanorupees = "9223372036854775807";
    row.prediction = {
      ...(row.prediction as EvaluationPrediction),
      nextTool: "issue_refund",
    };
  });

  const group = (await scoreEvaluationRun(f.definition, f.rows, "completed"))
    .groups[0]!;

  assert.equal(group.latency.meanMs, 12.5);
  assert.equal(group.latency.p50Ms, 12);
  assert.equal(group.latency.p95Ms, 23);
  assert.equal(
    group.cost.totalNanorupees,
    (9223372036854775807n * 24n).toString(),
  );
  assert.equal(group.cost.costPerCorrectNanorupees, null);
  assert.equal(group.accuracy, 0);
});

test("mismatched fingerprints, missing/duplicate/cross-target rows and invalid money fail closed", async () => {
  const f = await scoringFixture();

  await assert.rejects(
    scoreEvaluationRun(
      { ...f.definition, datasetFingerprint: "a".repeat(64) },
      f.rows,
      "completed",
    ),
    { message: "Evaluation scoring data unavailable" },
  );

  for (const rows of [
    f.rows.slice(1),
    [...f.rows.slice(1), f.rows[1]],
    [{ ...f.rows[0], model: "wrong-model" }, ...f.rows.slice(1)],
    [{ ...f.rows[0], costNanorupees: "-1" }, ...f.rows.slice(1)],
  ]) {
    await assert.rejects(scoreEvaluationRun(f.definition, rows, "completed"), {
      message: "Evaluation scoring data unavailable",
    });
  }
});
