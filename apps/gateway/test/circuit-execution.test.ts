import assert from "node:assert/strict";
import { test } from "node:test";
import { beginCircuit } from "../src/breaker/circuit-execution.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { createCircuitRedis } from "../src/breaker/redis-client.js";
import { circuitFixture } from "./circuit.fixtures.js";

const awaitAbort = async (signal: AbortSignal) => {
  if (signal.aborted) return;

  await new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
};

test("probe deadline aborts execution, counts failure and produces a sanitized timeout", async () => {
  const f = circuitFixture({ epoch: "one", probe: "token" });
  const execution = await beginCircuit(f.store, "fixture", undefined, 5);

  await awaitAbort(execution.signal);

  const error = execution.error(new Error("private detail"));

  assert.ok(error instanceof ProviderError);
  assert.equal(error.code, "provider_timeout");
  assert.equal(execution.outcome(error), "failure");

  await execution.finish(execution.outcome(error));

  assert.deepEqual(f.outcomes, ["failure"]);
});

test("caller cancellation wins over an elapsed probe deadline", async () => {
  const f = circuitFixture({ epoch: "one", probe: "token" });
  const caller = new AbortController();
  const execution = await beginCircuit(f.store, "fixture", caller.signal, 5);

  await awaitAbort(execution.signal);
  caller.abort();

  assert.equal(execution.outcome(new Error("cancelled")), "neutral");
  await execution.finish("neutral");

  assert.deepEqual(f.outcomes, ["neutral"]);
});

test("unreachable Redis fails within a bounded wait without returning connection details", async () => {
  const client = createCircuitRedis("redis://127.0.0.1:1");

  try {
    await assert.rejects(
      client.send("PING", []),
      (error: unknown) =>
        error instanceof Error &&
        error.message === "Circuit storage unavailable",
    );
  } finally {
    client.close();
  }
});
