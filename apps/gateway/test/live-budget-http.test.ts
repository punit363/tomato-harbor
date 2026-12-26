import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";
import { liveBudgetStore } from "./live-budget.fixtures.js";

for (const stream of [false, true]) {
  for (const dimension of ["tokens", "money"] as const) {
    test(`${dimension} exhaustion returns JSON 429 for stream=${stream} without provider execution`, async (t) => {
      const fake = liveBudgetStore(
        dimension === "tokens" ? 0n : null,
        dimension === "money" ? 0n : null,
      );
      let calls = 0;
      const f = chatFixture(
        [
          fakeProvider({
            complete: async () => {
              calls += 1;
              return completion;
            },
            stream: async function* () {
              calls += 1;
              yield {
                id: "unexpected",
                object: "chat.completion.chunk",
                created: 1,
                model: "model",
                choices: [],
              };
            },
          }),
        ],
        false,
        undefined,
        undefined,
        60,
        fake.store,
      );

      t.after(() => f.client.close());

      const response = await f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        headers: f.headers,
        payload: { ...chatInput, stream },
      });

      assert.equal(response.statusCode, 429);
      assert.match(response.headers["content-type"]!, /application\/json/);
      assert.equal(response.json().error.code, "budget_exhausted");
      assert.equal(response.headers["retry-after"], undefined);
      assert.equal(calls, 0);
    });
  }
}

test("concurrent HTTP requests cannot use capacity held by another in-flight attempt", async (t) => {
  const fake = liveBudgetStore(102n);
  let finish: () => void = () => undefined;
  let started: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  const f = chatFixture(
    [
      fakeProvider({
        complete: async () => {
          started();
          await waiting;
          return completion;
        },
      }),
    ],
    false,
    undefined,
    undefined,
    60,
    fake.store,
  );
  const input = {
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: { ...chatInput, max_completion_tokens: 2 },
  };

  t.after(() => {
    finish();
    return f.client.close();
  });

  const first = f.client.request(input);

  await entered;

  assert.equal((await f.client.request(input)).statusCode, 429);

  finish();

  assert.equal((await first).statusCode, 200);
  assert.equal(fake.spentTokens(), 12n);
  assert.equal(fake.heldTokens(), 0n);
});

test("missing budget storage and missing operator limits fail closed", async (t) => {
  let calls = 0;
  const provider = fakeProvider({
    complete: async () => {
      calls += 1;
      return completion;
    },
  });

  for (const missing of ["store", "config"]) {
    const f =
      missing === "store"
        ? chatFixture([provider], false, undefined, undefined, 60, null)
        : chatFixture(
            [provider],
            false,
            undefined,
            undefined,
            60,
            liveBudgetStore().store,
            null,
          );

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: chatInput,
    });

    assert.equal(response.statusCode, 503);
    assert.equal(
      response.json().error.code,
      missing === "store"
        ? "budget_unavailable"
        : "budget_model_not_configured",
    );
  }

  assert.equal(calls, 0);
});

test("unsupported request/cap returns 400 without reserving or dispatching", async (t) => {
  const fake = liveBudgetStore();
  const f = chatFixture(undefined, false, undefined, undefined, 60, fake.store);

  t.after(() => f.client.close());

  for (const payload of [
    { ...chatInput, n: 2 },
    { ...chatInput, max_tokens: 5000 },
  ]) {
    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload,
    });

    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, "budget_request_unsupported");
  }

  assert.equal(fake.records.size, 0);
});

test("an unknown failed attempt retains capacity and budget rejection prevents retry/fallback dispatch", async (t) => {
  const fake = liveBudgetStore(102n);
  let calls = 0;
  const { ProviderError } = await import("../src/providers/provider-error.js");
  const f = chatFixture(
    [
      fakeProvider({
        complete: async () => {
          calls += 1;
          throw new ProviderError("provider_unavailable", true);
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => {
          calls += 1;
          return completion;
        },
      }),
    ],
    false,
    undefined,
    undefined,
    60,
    fake.store,
  );

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: { ...chatInput, max_completion_tokens: 2 },
  });

  assert.equal(response.statusCode, 429);
  assert.equal(response.json().error.code, "budget_exhausted");
  assert.equal(calls, 1);
  assert.equal(fake.records.size, 1);
  assert.equal([...fake.records.values()][0]?.state, "uncertain");
});
