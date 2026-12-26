import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { chatFixture, fakeProvider } from "./chat.fixtures.js";
import { liveBudgetStore } from "./live-budget.fixtures.js";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  answer,
  initialInvalid,
  repairedValid,
  repairFixture,
  repairFormat,
} from "./repair.fixtures.js";

for (const stream of [false, true]) {
  test(`valid/refused/tool/truncated/unsafe answers do not initiate repair; stream=${stream}`, async (t) => {
    const valid = answer(repairedValid);
    const choice = valid.choices[0]!;
    const cases = [
      { value: valid, status: 200 },
      {
        value: {
          ...valid,
          choices: [
            {
              ...choice,
              message: { ...choice.message, refusal: "private-refusal" },
            },
          ],
        },
        status: 502,
      },
      {
        value: {
          ...valid,
          choices: [
            {
              ...choice,
              finish_reason: "tool_calls" as const,
              message: {
                ...choice.message,
                content: null,
                tool_calls: [
                  {
                    id: "x",
                    type: "function" as const,
                    function: { name: "tool", arguments: "{}" },
                  },
                ],
              },
            },
          ],
        },
        status: 502,
      },
      {
        value: {
          ...valid,
          choices: [{ ...choice, finish_reason: "length" as const }],
        },
        status: 502,
      },
      { value: answer('{"approved":true,"amount":1,"amount":2}'), status: 502 },
      {
        value: answer('{"approved":true,"amount":9007199254740993}'),
        status: 502,
      },
    ];

    for (const { value, status } of cases) {
      const f = repairFixture(async () => value);

      t.after(() => f.client.close());

      const response = await f.send(stream);

      assert.equal(response.statusCode, status);
      assert.equal(f.inputs.length, 1);
      assert.equal(
        f.events.find((event) => event.kind === "request")?.schemaRepairStatus,
        undefined,
      );
    }
  });

  test(`generated PII is redacted before being sent back for repair; stream=${stream}`, async (t) => {
    const f = repairFixture(async (index) =>
      answer(
        index === 0
          ? '{"approved":"test@example.com 9876543210","amount":250}'
          : repairedValid,
      ),
    );

    t.after(() => f.client.close());

    const response = await f.send(stream);
    const repair = JSON.stringify(f.inputs[1]);

    assert.equal(response.statusCode, 200);
    assert.match(repair, /\[EMAIL\]/);
    assert.match(repair, /\[PHONE\]/);
    assert.doesNotMatch(repair, /test@example.com|9876543210/);
    assert.doesNotMatch(
      JSON.stringify(f.events),
      /test@example.com|9876543210/,
    );
  });

  test(`fresh team policy can block generated repair content without a second charge; stream=${stream}`, async (t) => {
    const f = repairFixture(async () =>
      answer('{"approved":"casino","amount":250}'),
    );
    let reads = 0;

    f.topics.get = async (teamId) => ({
      teamId,
      revision: reads++,
      topics: reads > 1 ? [{ id: "gambling", phrases: ["casino"] }] : [],
      updatedAt: null,
    });
    t.after(() => f.client.close());

    const response = await f.send(stream);
    const terminal = f.events.find((event) => event.kind === "request")!;

    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, "topic_blocked");
    assert.equal(f.inputs.length, 1);
    assert.equal(f.budgets.records.size, 1);
    assert.equal(terminal.schemaRepairStatus, "blocked");
    assert.equal(terminal.topicsRevision, 0);
    assert.equal(terminal.topicsStatus, "allowed");
    assert.doesNotMatch(response.body + JSON.stringify(f.events), /casino/);
  });

  test(`client cancellation during repair cancels upstream and retains uncertain repair usage; stream=${stream}`, async (t) => {
    const started = Promise.withResolvers<void>();
    const f = repairFixture(async (index, _input, signal) => {
      if (index === 0) return answer(initialInvalid);

      started.resolve();

      return new Promise((_, reject) => {
        const abort = () => reject(signal?.reason ?? new Error("Cancelled"));

        signal?.addEventListener("abort", abort, { once: true });

        if (signal?.aborted) abort();
      });
    });
    const cancellation = new AbortController();

    t.after(() => f.client.close());

    const response = fetch(`${await f.client.baseURL()}/v1/chat/completions`, {
      method: "POST",
      headers: { ...f.headers, "content-type": "application/json" },
      body: JSON.stringify({
        model: "auto",
        messages: [{ role: "user", content: "Hello" }],
        response_format: repairFormat,
        stream,
      }),
      signal: cancellation.signal,
    });
    const rejected = assert.rejects(response);

    await started.promise;
    cancellation.abort();
    await rejected;
    await sleep(30);

    const records = [...f.budgets.records.values()];

    assert.equal(f.inputs.length, 2);
    assert.equal(records[0]!.state, "settled");
    assert.equal(records[1]!.state, "uncertain");
    assert.equal(
      f.events.find((event) => event.kind === "request")?.status,
      "cancelled",
    );
  });
}

test("a forced initial fallback pins the sole repair to the actual alternate provider", async (t) => {
  let openai = 0;
  let gemini = 0;
  const f = chatFixture(
    [
      fakeProvider({
        complete: async () => {
          openai += 1;
          throw new ProviderError("provider_unavailable", true, 503);
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => {
          gemini += 1;

          return answer(gemini === 1 ? initialInvalid : repairedValid);
        },
      }),
    ],
    true,
  );

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: { ...f.headers, "x-tomato-chaos": "fail-provider=openai" },
    payload: {
      model: "auto",
      messages: [{ role: "user", content: "Hello" }],
      response_format: repairFormat,
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(openai, 0);
  assert.equal(gemini, 2);
  assert.equal(response.headers["x-tomato-provider"], "gemini");
  assert.equal(response.headers["x-tomato-fallback"], "true");
});

test("concurrent repair reservations cannot reuse the same remaining team allowance", async (t) => {
  const initialReady = Promise.withResolvers<void>();
  const finishRepair = Promise.withResolvers<void>();
  const budgets = liveBudgetStore(4296n);
  let initialCalls = 0;
  let repairCalls = 0;
  const f = chatFixture(
    [
      fakeProvider({
        complete: async (input) => {
          if (input.messages.length === 1) {
            initialCalls += 1;

            if (initialCalls === 2) initialReady.resolve();

            await initialReady.promise;

            return answer(initialInvalid);
          }

          repairCalls += 1;
          await finishRepair.promise;

          return answer(repairedValid);
        },
      }),
    ],
    false,
    undefined,
    undefined,
    60,
    budgets.store,
  );
  const send = () =>
    f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: {
        model: "auto",
        messages: [{ role: "user", content: "Hello" }],
        response_format: repairFormat,
      },
    });

  t.after(() => f.client.close());

  try {
    const first = send();
    const second = send();
    const blocked = await Promise.race([first, second]);

    assert.equal(blocked.statusCode, 429);
    assert.equal(initialCalls, 2);
    assert.equal(repairCalls, 1);

    finishRepair.resolve();

    const responses = await Promise.all([first, second]);

    assert.deepEqual(
      responses.map((response) => response.statusCode).sort(),
      [200, 429],
    );
    assert.equal(budgets.records.size, 3);
    assert.ok(
      [...budgets.records.values()].every(
        (record) => record.state === "settled",
      ),
    );
  } finally {
    finishRepair.resolve();
  }
});

test("cancellation during fresh repair policy lookup cannot start another paid attempt", async (t) => {
  const lookup = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = repairFixture();
  const cancellation = new AbortController();
  let reads = 0;

  f.topics.get = async (teamId) => {
    reads += 1;

    if (reads === 2) {
      lookup.resolve();
      await release.promise;
    }

    return { teamId, revision: 0, topics: [], updatedAt: null };
  };
  t.after(() => f.client.close());

  const response = fetch(`${await f.client.baseURL()}/v1/chat/completions`, {
    method: "POST",
    headers: { ...f.headers, "content-type": "application/json" },
    body: JSON.stringify({
      model: "auto",
      messages: [{ role: "user", content: "Hello" }],
      response_format: repairFormat,
    }),
    signal: cancellation.signal,
  });
  const rejected = assert.rejects(response);

  await lookup.promise;
  cancellation.abort();
  await rejected;
  await sleep(20);
  release.resolve();
  await sleep(20);

  const terminal = f.events.find((event) => event.kind === "request")!;

  assert.equal(f.inputs.length, 1);
  assert.equal(f.budgets.records.size, 1);
  assert.equal(terminal.status, "cancelled");
  assert.equal(terminal.schemaRepairStatus, "admission");
  assert.equal(terminal.schemaRepairDurationMs, undefined);
});

for (const repairFails of [false, true]) {
  test(`initial transport fallback cannot restart when the pinned repair finishes; repairFails=${repairFails}`, async (t) => {
    let openai = 0;
    let gemini = 0;
    const f = chatFixture([
      fakeProvider({
        complete: async () => {
          openai += 1;

          throw new ProviderError("provider_unavailable", true, 503);
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => {
          gemini += 1;

          if (gemini === 2 && repairFails)
            throw new ProviderError("provider_unavailable", true, 503);

          return answer(gemini === 1 ? initialInvalid : repairedValid);
        },
      }),
    ]);

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: {
        model: "auto",
        messages: [{ role: "user", content: "Hello" }],
        response_format: repairFormat,
      },
    });

    assert.equal(response.statusCode, repairFails ? 503 : 200);
    assert.equal(openai, 2);
    assert.equal(gemini, 2);
  });
}
