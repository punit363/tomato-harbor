import assert from "node:assert/strict";
import { test } from "node:test";
import { providerWithCircuit } from "../src/breaker/circuit.provider.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { circuitFixture } from "./circuit.fixtures.js";
import { chunk, fakeProvider } from "./chat.fixtures.js";

const request = { messages: [] };

test("stream records success only after completion", async () => {
  const f = circuitFixture();
  const provider = providerWithCircuit(fakeProvider(), f.store);

  for await (const event of provider.stream(request)) {
    assert.equal(event.id, chunk.id);
    assert.deepEqual(f.outcomes, []);
  }

  assert.deepEqual(f.outcomes, ["success"]);
});

test("partial stream failure is recorded without restarting it", async () => {
  const f = circuitFixture();
  let calls = 0;
  const provider = providerWithCircuit(
    fakeProvider({
      stream: async function* () {
        calls += 1;
        yield chunk;
        throw new ProviderError("provider_unavailable", true, 503);
      },
    }),
    f.store,
  );

  await assert.rejects(async () => {
    for await (const event of provider.stream(request))
      assert.equal(event.id, chunk.id);
  });

  assert.equal(calls, 1);
  assert.deepEqual(f.outcomes, ["failure"]);
});

test("early consumer exit closes upstream and releases probe neutrally", async () => {
  const f = circuitFixture({ epoch: "one", probe: "lease-token" });
  let closed = false;
  const provider = providerWithCircuit(
    fakeProvider({
      stream: async function* () {
        try {
          yield chunk;
          yield chunk;
        } finally {
          closed = true;
        }
      },
    }),
    f.store,
  );

  for await (const event of provider.stream(request)) {
    assert.equal(event.id, chunk.id);
    break;
  }

  assert.equal(closed, true);
  assert.deepEqual(f.outcomes, ["neutral"]);
});

test("empty recovery probe records failure with no retry", async () => {
  const f = circuitFixture({ epoch: "one", probe: "lease-token" });
  let calls = 0;
  const provider = providerWithCircuit(
    fakeProvider({
      stream: async function* () {
        calls += 1;
        yield* [];
      },
    }),
    f.store,
  );

  await assert.rejects(async () => {
    for await (const event of provider.stream(request)) assert.fail(event.id);
  }, ProviderError);

  assert.equal(calls, 1);
  assert.deepEqual(f.outcomes, ["failure"]);
});
