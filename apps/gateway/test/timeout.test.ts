import assert from "node:assert/strict";
import { test } from "node:test";
import { createOpenAIProvider } from "../src/providers/openai.provider.js";
import { createDeadline } from "../src/timeouts/deadline.js";
import { providerWithTimeouts } from "../src/timeouts/timeout.provider.js";
import { providerWithCircuit } from "../src/breaker/circuit.provider.js";
import { providerWithFallback } from "../src/services/fallback.service.js";
import { providerWithRetry } from "../src/services/retry.service.js";
import { ProviderError } from "../src/providers/provider-error.js";
import type { CircuitOutcome } from "../src/breaker/breaker.types.js";
import { completion, fakeProvider } from "./chat.fixtures.js";
import { isCancellation, isTimeout, never, sleep } from "./timeout.fixtures.js";

const request = { messages: [] };

test("a stalled completion is bounded even when upstream ignores abort", async () => {
  let upstream: AbortSignal | undefined;
  const provider = providerWithTimeouts(
    fakeProvider({
      complete: async (_request, signal) => {
        upstream = signal;
        return never();
      },
    }),
    { firstResultMs: 10 },
  );

  await assert.rejects(provider.complete(request), isTimeout);

  assert.equal(upstream?.aborted, true);
});

test("success preserves usage and clears its timer", async () => {
  let upstream: AbortSignal | undefined;
  const result = await providerWithTimeouts(
    fakeProvider({
      complete: async (_request, signal) => {
        upstream = signal;
        return completion;
      },
    }),
    { firstResultMs: 10 },
  ).complete(request);

  await sleep(20);

  assert.equal(result, completion);
  assert.equal(upstream?.aborted, true);
  assert.equal(isTimeout(upstream?.reason), false);
});

test("upstream rejection is preserved and does not leave a timeout", async () => {
  const failure = new ProviderError("provider_rejected_request", false, 400);
  const provider = providerWithTimeouts(
    fakeProvider({
      complete: async () => {
        throw failure;
      },
    }),
    { firstResultMs: 10 },
  );

  await assert.rejects(
    provider.complete(request),
    (error) => error === failure,
  );
});

test("already cancelled requests never invoke the provider", async () => {
  const controller = new AbortController();
  let calls = 0;
  const provider = providerWithTimeouts(
    fakeProvider({
      complete: async () => {
        calls += 1;
        return completion;
      },
    }),
    { firstResultMs: 10 },
  );

  controller.abort();

  await assert.rejects(
    provider.complete(request, controller.signal),
    isCancellation,
  );

  assert.equal(calls, 0);
});

test("cancellation interrupts an in-flight wait without becoming a timeout", async () => {
  const controller = new AbortController();
  const provider = providerWithTimeouts(
    fakeProvider({
      complete: async () => never(),
    }),
    { firstResultMs: 1000 },
  );
  const result = provider.complete(request, controller.signal);

  controller.abort();

  await assert.rejects(result, isCancellation);
});

test("an attempt timeout can retry and then recover through fallback", async () => {
  const calls: string[] = [];
  const primary = providerWithTimeouts(
    fakeProvider({
      complete: async () => {
        calls.push("primary");
        return never();
      },
    }),
    { firstResultMs: 10 },
  );
  const retrying = providerWithRetry(primary, { wait: async () => undefined });
  const secondary = fakeProvider({
    name: "gemini",
    complete: async () => {
      calls.push("secondary");
      return completion;
    },
  });
  const provider = providerWithFallback([retrying, secondary], "auto")!;

  assert.equal(await provider.complete(request), completion);
  assert.deepEqual(calls, ["primary", "primary", "secondary"]);
});

test("the shared deadline interrupts retry backoff and prevents fallback", async () => {
  let calls = 0;
  let alternate = false;
  const primary = providerWithRetry(
    fakeProvider({
      complete: async () => {
        calls += 1;
        throw new ProviderError("provider_unavailable", true);
      },
    }),
  );
  const fallback = providerWithFallback(
    [
      primary,
      fakeProvider({
        name: "gemini",
        complete: async () => {
          alternate = true;
          return completion;
        },
      }),
    ],
    "auto",
  )!;
  const provider = providerWithTimeouts(fallback, { firstResultMs: 10 });

  await assert.rejects(provider.complete(request), isTimeout);
  await sleep(30);

  assert.equal(calls, 1);
  assert.equal(alternate, false);
});

test("shared deadline is not restarted when fallback changes providers", async () => {
  const signals: AbortSignal[] = [];
  const provider = providerWithTimeouts(
    providerWithFallback(
      [
        fakeProvider({
          complete: async (_request, signal) => {
            signals.push(signal!);
            await sleep(10);
            throw new ProviderError("provider_timeout", true);
          },
        }),
        fakeProvider({
          name: "gemini",
          complete: async (_request, signal) => {
            signals.push(signal!);
            return never();
          },
        }),
      ],
      "auto",
    )!,
    { firstResultMs: 40 },
  );

  await assert.rejects(provider.complete(request), isTimeout);

  assert.equal(signals.length, 2);
  assert.equal(signals[0], signals[1]);
  assert.equal(signals[1]?.aborted, true);
});

test("an exhausted attempt timeout is a breaker failure", async () => {
  const outcomes: CircuitOutcome[] = [];
  const provider = providerWithCircuit(
    providerWithTimeouts(
      fakeProvider({
        complete: async () => never(),
      }),
      { firstResultMs: 5 },
    ),
    {
      acquire: async () => ({ epoch: "test", probe: "" }),
      settle: async (_key, _permit, outcome) => {
        outcomes.push(outcome);
      },
    },
  );

  await assert.rejects(provider.complete(request), isTimeout);

  assert.deepEqual(outcomes, ["failure"]);
});

test("shared deadline cancellation is neutral to provider health", async () => {
  const outcomes: CircuitOutcome[] = [];
  const circuit = providerWithCircuit(
    providerWithTimeouts(
      fakeProvider({
        complete: async () => never(),
      }),
      { firstResultMs: 1000 },
    ),
    {
      acquire: async () => ({ epoch: "test", probe: "" }),
      settle: async (_key, _permit, outcome) => {
        outcomes.push(outcome);
      },
    },
  );
  const provider = providerWithTimeouts(circuit, { firstResultMs: 10 });

  await assert.rejects(provider.complete(request), isTimeout);
  await sleep(20);

  assert.deepEqual(outcomes, ["neutral"]);
});

test("deadline scopes stop and rearm without stale timeout callbacks", async () => {
  const deadline = createDeadline();

  deadline.arm(5);
  deadline.stop();
  await sleep(15);

  assert.equal(deadline.signal.aborted, false);

  deadline.arm(5);

  await assert.rejects(
    deadline.run(() => never()),
    isTimeout,
  );

  deadline.dispose();
});

test("timeout abort reaches the official SDK transport and retains timeout classification", async () => {
  let transport: AbortSignal | null | undefined;
  const sdk = createOpenAIProvider({
    apiKey: "synthetic-key",
    model: "synthetic-model",
    fetch: async (_url, init) => {
      transport = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(transport?.reason);

        transport?.addEventListener("abort", abort, { once: true });

        if (transport?.aborted) abort();
      });
    },
  });
  const provider = providerWithTimeouts(sdk, { firstResultMs: 50 });

  await assert.rejects(provider.complete(request), isTimeout);

  assert.equal(transport?.aborted, true);
});
