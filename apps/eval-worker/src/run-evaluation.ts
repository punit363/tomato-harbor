import { setTimeout as sleep } from "node:timers/promises";
import { getRefundEvaluationDataset } from "@tomato/contracts";
import type { EvaluationStore } from "@tomato/database";
import { createEvaluationAccess } from "./access.js";
import { executeEvaluationCase } from "./gateway-client.js";

type WorkStore = Pick<
  EvaluationStore,
  "claim" | "heartbeat" | "nextCase" | "record" | "finish" | "fail" | "abandon"
>;

export const runEvaluation = async (
  id: string,
  store: WorkStore,
  config: { origin: string; concurrency: number; requestIntervalMs?: number },
  signal: AbortSignal,
  execute = executeEvaluationCase,
  deadlineOverride?: AbortSignal,
) => {
  const access = createEvaluationAccess();
  const run = await store.claim(id, access.material);

  if (!run) return;

  const lost = new AbortController();
  const deadline = deadlineOverride ?? AbortSignal.timeout(run.remainingMs);
  const stop = AbortSignal.any([signal, lost.signal, deadline]);
  let renewing = false;
  let nextStart = 0;
  const heartbeat = setInterval(() => {
    if (renewing) return;

    renewing = true;
    void store
      .heartbeat(id, run.token)
      .then((alive) => {
        if (!alive) lost.abort();
      })
      .catch(() => lost.abort())
      .finally(() => {
        renewing = false;
      });
  }, 20_000);

  heartbeat.unref();

  try {
    const dataset = await getRefundEvaluationDataset();

    if (
      dataset.fingerprint !== run.definition.datasetFingerprint ||
      dataset.id !== run.definition.request.datasetId ||
      dataset.version !== run.definition.request.datasetVersion
    ) {
      await store.fail(id, run.token, "dataset_mismatch");

      return;
    }

    const lane = async () => {
      while (!stop.aborted) {
        // One shared start schedule caps the temporary key below 30 requests/minute.
        const wait = Math.max(0, nextStart - Date.now());

        nextStart =
          Math.max(nextStart, Date.now()) + (config.requestIntervalMs ?? 2100);
        await sleep(wait, undefined, { signal: stop });

        if (stop.aborted) return;

        const item = await store.nextCase(id, run.token);

        if (!item) return;

        const entry = dataset.cases.find((value) => value.id === item.caseId);
        const prompt = run.definition.prompts.find(
          (value) => value.version === item.promptVersion,
        );
        const target = run.definition.request.targets.find(
          (value) =>
            value.provider === item.provider && value.model === item.model,
        );

        if (!entry || !prompt || !target) {
          lost.abort();
          throw new Error("Invalid evaluation snapshot");
        }

        const result = await execute({
          origin: config.origin,
          apiKey: access.apiKey,
          template: prompt.template,
          entry,
          policy: dataset.policy,
          target,
          maxOutputTokens: run.definition.request.maxOutputTokens,
          signal: stop,
        });

        if (!(await store.record(id, run.token, item.caseIndex, result))) {
          lost.abort();

          return;
        }
      }
    };
    const lanes = await Promise.allSettled(
      Array.from({ length: config.concurrency }, () =>
        lane().catch((error: unknown) => {
          lost.abort();
          throw error;
        }),
      ),
    );

    if (signal.aborted) throw new Error("Evaluation interrupted");

    // Deadline-triggered sleep/fetch rejection must terminate the durable run, not requeue it.
    if (deadline.aborted) {
      await store.fail(id, run.token, "run_deadline");

      return;
    }

    if (lost.signal.aborted || lanes.some((lane) => lane.status === "rejected"))
      throw new Error("Evaluation interrupted");

    if (!(await store.finish(id, run.token)))
      throw new Error("Evaluation is incomplete");
  } finally {
    clearInterval(heartbeat);
    await store.abandon(id, run.token);
  }
};
