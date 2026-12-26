import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  getRefundEvaluationDataset,
  refundEvaluationPrompt,
  type EvaluationResult,
} from "@tomato/contracts";
import { runEvaluation } from "../src/run-evaluation.js";

const fixture = async () => {
  const dataset = await getRefundEvaluationDataset();
  const id = randomUUID();
  const token = randomUUID();
  const claim = {
    id,
    teamId: randomUUID(),
    remainingMs: 1_800_000,
    token,
    definition: {
      request: {
        idempotencyKey: randomUUID(),
        datasetId: "refund-resolution" as const,
        datasetVersion: 1 as const,
        promptName: "refund",
        promptVersions: [1],
        targets: [{ provider: "openai" as const, model: "test-model" }],
        maxOutputTokens: 128,
      },
      datasetFingerprint: dataset.fingerprint,
      prompts: [{ version: 1, template: refundEvaluationPrompt }],
    },
  };
  let next = 0;
  let finished = 0;
  let abandoned = 0;
  const failures: string[] = [];
  const records: EvaluationResult[] = [];
  const store: Parameters<typeof runEvaluation>[1] = {
    claim: async () => claim,
    heartbeat: async () => true,
    nextCase: async () =>
      next++ === 0
        ? {
            caseIndex: 0,
            caseId: dataset.cases[0]!.id,
            promptVersion: 1,
            provider: "openai",
            model: "test-model",
          }
        : undefined,
    record: async (_id, _token, _index, result) => {
      records.push(result);
      return true;
    },

    finish: async () => {
      finished += 1;
      return true;
    },

    fail: async (_id, _token, code) => {
      failures.push(code);
    },

    abandon: async () => {
      abandoned += 1;
    },
  };
  const result: EvaluationResult = {
    status: "succeeded",
    prediction: dataset.cases[0]!.expected,
    usage: null,
    requestId: randomUUID(),
    durationMs: 3,
    costStatus: "confirmed",
    costNanorupees: "1",
    pricingVersion: "synthetic-v1",
    errorCode: null,
  };

  return {
    id,
    store,
    claim,
    result,
    records,
    failures,
    finished: () => finished,
    abandoned: () => abandoned,
  };
};

test("run processes its pinned snapshot and finalizes using a temporary in-memory key", async () => {
  const f = await fixture();

  await runEvaluation(
    f.id,
    f.store,
    { origin: "https://gateway.example.test", concurrency: 1 },
    new AbortController().signal,
    async (input) => {
      assert.match(input.apiKey, /^tm_[A-Za-z0-9_-]{43}$/);
      assert.equal(input.template, refundEvaluationPrompt);
      assert.equal(input.target.model, "test-model");

      return f.result;
    },
  );

  assert.equal(f.records.length, 1);
  assert.equal(f.finished(), 1);
  assert.equal(f.abandoned(), 1);
});

test("duplicate/finished claims and dataset mismatches never call a provider", async () => {
  const f = await fixture();
  let executed = 0;
  const execute = async () => {
    executed += 1;
    return f.result;
  };

  f.store.claim = async () => undefined;

  await runEvaluation(
    f.id,
    f.store,
    { origin: "https://gateway.example.test", concurrency: 1 },
    new AbortController().signal,
    execute,
  );

  f.claim.definition.datasetFingerprint = "a".repeat(64);
  f.store.claim = async () => f.claim;

  await runEvaluation(
    f.id,
    f.store,
    { origin: "https://gateway.example.test", concurrency: 1 },
    new AbortController().signal,
    execute,
  );

  assert.equal(executed, 0);
  assert.deepEqual(f.failures, ["dataset_mismatch"]);
  assert.equal(f.finished(), 0);
});

test("a lost lease aborts further work and does not falsely finish the run", async () => {
  const f = await fixture();

  f.store.record = async () => false;

  await assert.rejects(
    runEvaluation(
      f.id,
      f.store,
      { origin: "https://gateway.example.test", concurrency: 2 },
      new AbortController().signal,
      async () => f.result,
    ),
  );

  assert.equal(f.finished(), 0);
  assert.equal(f.abandoned(), 1);
});

test("deadline expiration while pacing fails the run instead of requeuing with more budget", async () => {
  const f = await fixture();
  const deadline = new AbortController();

  await runEvaluation(
    f.id,
    f.store,
    { origin: "https://gateway.example.test", concurrency: 1 },
    new AbortController().signal,
    async () => {
      setTimeout(() => deadline.abort(), 20);

      return f.result;
    },
    deadline.signal,
  );

  assert.deepEqual(f.failures, ["run_deadline"]);
  assert.equal(f.records.length, 1);
  assert.equal(f.finished(), 0);
  assert.equal(f.abandoned(), 1);
});
