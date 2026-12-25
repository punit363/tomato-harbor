import assert from "node:assert/strict";
import { test } from "node:test";
import { providerWithCircuit } from "../src/breaker/circuit.provider.js";
import {
  circuitKey,
  createRedisCircuitStore,
} from "../src/breaker/redis-circuit.store.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { circuitFixture } from "./circuit.fixtures.js";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

const input = { messages: [] };

test("open circuit skips provider and uses the configured fallback through HTTP", async (t) => {
  let primaryCalls = 0;
  const f = circuitFixture();

  f.store.acquire = async (key) =>
    key === circuitKey(fakeProvider())
      ? undefined
      : { epoch: "one", probe: "" };

  const http = chatFixture(
    [
      fakeProvider({
        complete: async () => {
          primaryCalls += 1;
          return completion;
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => ({ ...completion, model: "gemini-model" }),
      }),
    ],
    false,
    f.store,
  );

  t.after(() => http.client.close());

  const response = await http.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: http.headers,
    payload: chatInput,
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().model, "gemini-model");
  assert.equal(primaryCalls, 0);
  assert.deepEqual(f.outcomes, ["success"]);
});

test("missing circuit store fails safely before any provider call", async () => {
  const f = circuitFixture();
  let called = false;

  f.store.acquire = async () => {
    throw new Error("private redis credentials");
  };

  const provider = providerWithCircuit(
    fakeProvider({
      complete: async () => {
        called = true;
        return completion;
      },
    }),
    f.store,
  );

  await assert.rejects(
    provider.complete(input),
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "breaker_unavailable" &&
      !String(error).includes("private"),
  );

  assert.equal(called, false);
  assert.deepEqual(f.outcomes, []);
});

test("normal retries count as one exhausted request outcome", async () => {
  const f = circuitFixture();
  let calls = 0;
  const provider = providerWithCircuit(
    fakeProvider({
      complete: async () => {
        calls += 1;
        throw new ProviderError("provider_unavailable", true, 503);
      },
    }),
    f.store,
  );

  await assert.rejects(provider.complete(input), ProviderError);

  assert.equal(calls, 2);
  assert.deepEqual(f.outcomes, ["failure"]);
});

test("half-open probe gets only one SDK attempt", async () => {
  const f = circuitFixture({ epoch: "one", probe: "lease-token" });
  let calls = 0;
  const provider = providerWithCircuit(
    fakeProvider({
      complete: async () => {
        calls += 1;
        throw new ProviderError("provider_timeout", true);
      },
    }),
    f.store,
  );

  await assert.rejects(provider.complete(input), ProviderError);

  assert.equal(calls, 1);
  assert.deepEqual(f.outcomes, ["failure"]);
});

test("successful probe closes through settlement and preserves usage", async () => {
  const f = circuitFixture({ epoch: "one", probe: "lease-token" });
  const provider = providerWithCircuit(fakeProvider(), f.store);

  assert.deepEqual(await provider.complete(input), completion);
  assert.deepEqual(f.outcomes, ["success"]);
});

test("rejected input is neutral rather than unhealthy", async () => {
  const f = circuitFixture();
  const provider = providerWithCircuit(
    fakeProvider({
      complete: async () => {
        throw new ProviderError("provider_rejected_request", false, 400);
      },
    }),
    f.store,
  );

  await assert.rejects(provider.complete(input));

  assert.deepEqual(f.outcomes, ["neutral"]);
});

test("caller cancellation after admission releases a probe neutrally", async () => {
  const f = circuitFixture({ epoch: "one", probe: "lease-token" });
  const controller = new AbortController();

  f.store.acquire = async () => {
    controller.abort();
    return { epoch: "one", probe: "lease-token" };
  };

  const provider = providerWithCircuit(
    fakeProvider({
      complete: async () => assert.fail("cancelled provider must not run"),
    }),
    f.store,
  );

  await assert.rejects(provider.complete(input, controller.signal));

  assert.deepEqual(f.outcomes, ["neutral"]);
});

test("settlement storage failure cannot turn a successful billable result into fallback", async () => {
  const f = circuitFixture();

  f.store.settle = async () => {
    throw new Error("private redis error");
  };

  const provider = providerWithCircuit(fakeProvider(), f.store);

  assert.deepEqual(await provider.complete(input), completion);
});

test("provider/model breaker keys are independent and do not expose raw model strings", () => {
  assert.notEqual(
    circuitKey(fakeProvider()),
    circuitKey(fakeProvider({ name: "gemini" })),
  );
  assert.notEqual(
    circuitKey(fakeProvider()),
    circuitKey(fakeProvider({ model: "other" })),
  );
  assert.ok(!circuitKey(fakeProvider()).includes("openai-model"));
});

test("Redis store rejects malformed permits instead of admitting unsafely", async () => {
  for (const result of [null, ["one"], ["", ""], [12, ""], ["one", 12]]) {
    const store = createRedisCircuitStore({ send: async () => result });

    await assert.rejects(store.acquire("fixture"));
  }
});

test("chaos-excluded provider never acquires or settles shared health", async (t) => {
  const f = circuitFixture();
  const http = chatFixture(
    [fakeProvider(), fakeProvider({ name: "gemini", model: "gemini-model" })],
    true,
    f.store,
  );

  t.after(() => http.client.close());

  const response = await http.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: { ...http.headers, "x-tomato-chaos": "fail-provider=openai" },
    payload: chatInput,
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(f.keys, [
    circuitKey(fakeProvider({ name: "gemini", model: "gemini-model" })),
  ]);
  assert.deepEqual(f.outcomes, ["success"]);
});
