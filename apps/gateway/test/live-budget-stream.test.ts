import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { providerWithBudget } from "../src/budgets/execution/budget.provider.js";
import { providerWithRetry } from "../src/services/retry.service.js";
import { providerWithTimeouts } from "../src/timeouts/timeout.provider.js";
import { budgetExecution, liveBudgetStore } from "./live-budget.fixtures.js";
import {
  chatFixture,
  chatInput,
  chunk,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";
import { collect } from "./timeout.fixtures.js";

const request = { messages: chatInput.messages, max_completion_tokens: 2 };

for (const includeUsage of [false, true]) {
  test(`HTTP stream settles actual tokens with client include_usage=${includeUsage}`, async (t) => {
    const fake = liveBudgetStore();
    const f = chatFixture(
      undefined,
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
      payload: {
        ...chatInput,
        ...request,
        stream: true,
        stream_options: { include_usage: includeUsage },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.match(response.body, /\[DONE\]/);
    assert.equal(response.body.includes("prompt_tokens"), includeUsage);
    assert.equal(fake.spentTokens(), 12n);
    assert.equal(fake.heldTokens(), 0n);
  });
}

for (const outcome of [
  "missing",
  "malformed",
  "conflicting",
  "partial",
] as const) {
  test(`${outcome} streaming usage stays held without replay`, async () => {
    const fake = liveBudgetStore();
    let calls = 0;
    const original = fakeProvider({
      stream: async function* () {
        calls += 1;
        yield chunk;

        if (outcome === "partial") throw new Error("private transport failure");
        if (outcome === "malformed")
          yield {
            ...chunk,
            choices: [],
            usage: {
              prompt_tokens: 10,
              completion_tokens: 2,
              total_tokens: 500,
            },
          };
        if (outcome === "conflicting") {
          yield { ...chunk, choices: [], usage: completion.usage };
          yield {
            ...chunk,
            choices: [],
            usage: {
              prompt_tokens: 11,
              completion_tokens: 2,
              total_tokens: 13,
            },
          };
        }
      },
    });
    const provider = providerWithRetry(
      providerWithBudget(original, budgetExecution(original, fake)),
      { wait: async () => undefined },
    );

    if (outcome === "partial")
      await assert.rejects(collect(provider.stream(request)));
    else await collect(provider.stream(request));

    assert.equal(calls, 1);
    assert.equal(fake.spentTokens(), 0n);
    assert.equal(fake.heldTokens(), 102n);
    assert.equal([...fake.records.values()][0]?.state, "uncertain");
  });
}

test("consumer exit retains unknown usage even if a usage chunk was seen before EOF", async () => {
  const fake = liveBudgetStore();
  const original = fakeProvider({
    stream: async function* () {
      yield { ...chunk, choices: [], usage: completion.usage };
      yield chunk;
    },
  });
  const source = providerWithBudget(
    original,
    budgetExecution(original, fake),
  ).stream(request);

  for await (const event of source) {
    assert.ok(event.usage);
    break;
  }

  assert.equal(fake.heldTokens(), 102n);
  assert.equal([...fake.records.values()][0]?.state, "uncertain");
});

test("idle timeout after output retains the attempt and never restarts it", async () => {
  const fake = liveBudgetStore();
  let calls = 0;
  const original = fakeProvider({
    stream: async function* () {
      calls += 1;
      yield chunk;
      await new Promise(() => undefined);
    },
  });
  const timed = providerWithTimeouts(original, {
    firstResultMs: 10,
    idleMs: 5,
  });
  const provider = providerWithRetry(
    providerWithBudget(timed, budgetExecution(original, fake)),
    { wait: async () => undefined },
  );

  await assert.rejects(collect(provider.stream(request)));

  assert.equal(calls, 1);
  assert.equal(fake.heldTokens(), 102n);
  assert.equal([...fake.records.values()][0]?.state, "uncertain");
});

test("HTTP client disconnect cancels upstream and retains durable admission for reconciliation", async (t) => {
  const fake = liveBudgetStore();
  let marked: () => void = () => undefined;
  let upstreamAborted = false;
  const finalized = new Promise<void>((resolve) => {
    marked = resolve;
  });
  const store = {
    ...fake.store,
    markUncertain: async (team: string, id: string) => {
      const result = await fake.store.markUncertain(team, id);

      marked();
      return result;
    },
  };
  const original = fakeProvider({
    stream: async function* (_request, signal) {
      yield chunk;
      await new Promise<void>((resolve) => {
        const aborted = () => {
          upstreamAborted = true;
          resolve();
        };

        signal?.addEventListener("abort", aborted, { once: true });
        if (signal?.aborted) aborted();
      });
      signal?.throwIfAborted();
    },
  });
  const f = chatFixture([original], false, undefined, undefined, 60, store);
  const controller = new AbortController();

  t.after(() => {
    controller.abort();
    return f.client.close();
  });

  const response = await fetch(
    `${await f.client.baseURL()}/v1/chat/completions`,
    {
      method: "POST",
      headers: { ...f.headers, "content-type": "application/json" },
      body: JSON.stringify({ ...chatInput, ...request, stream: true }),
      signal: controller.signal,
    },
  );
  const reader = response.body!.getReader();

  await reader.read();
  controller.abort();
  await reader.cancel().catch(() => undefined);
  await Promise.race([
    finalized,
    sleep(1000).then(() => {
      throw new Error("Accounting did not finalize on disconnect");
    }),
  ]);

  assert.equal(upstreamAborted, true);
  assert.equal(fake.heldTokens(), 102n);
  assert.equal([...fake.records.values()][0]?.state, "uncertain");
});
