import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";
import {
  liveBudgetStore,
  syntheticBudgetConfig,
} from "./live-budget.fixtures.js";
import type { TraceEvent } from "../src/tracing/trace.events.js";
import { ProviderError } from "../src/providers/provider-error.js";

const setup = (providers = [fakeProvider()], budgets = liveBudgetStore()) => {
  const events: TraceEvent[] = [];
  const f = chatFixture(
    providers,
    false,
    undefined,
    undefined,
    60,
    budgets.store,
    syntheticBudgetConfig(providers),
    { emit: (event) => events.push(event) },
  );

  return { ...f, events, budgets };
};

for (const stream of [false, true]) {
  test(`stream=${stream} emits request, attempt and confirmed budget metadata without customer content`, async (t) => {
    const f = setup();

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: {
        ...chatInput,
        messages: [
          { role: "user", content: "Contact test@example.com on 9876543210" },
        ],
        stream,
      },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(
      f.events.filter((event) => event.kind === "request").length,
      1,
    );
    assert.equal(
      f.events.filter((event) => event.kind === "attempt").length,
      1,
    );

    const budget = f.events.find((event) => event.kind === "budget")!;
    const attempt = f.events.find((event) => event.kind === "attempt")!;

    assert.equal(budget.status, "settled");
    assert.equal(budget.inputTokens, 10);
    assert.equal(budget.outputTokens, 2);
    assert.ok(budget.totalNanorupees);
    assert.equal(budget.attemptId, attempt.attemptId);
    assert.equal(attempt.ordinal, 1);
    assert.match(attempt.modelHash!, /^[a-f0-9]{64}$/);
    assert.ok(
      f.events.every(
        (event) => event.requestId === response.headers["x-request-id"],
      ),
    );
    assert.doesNotMatch(
      JSON.stringify(f.events),
      /test@example|9876543210|openai-model|Bearer|tm_/,
    );

    if (stream) assert.ok(attempt.firstChunkMs !== undefined);
  });
}

test("retry and fallback get distinct ordered attempt events sharing one request ID", async (t) => {
  const f = setup([
    fakeProvider({
      complete: async () => {
        throw new ProviderError("provider_unavailable", true);
      },
    }),
    fakeProvider({
      name: "gemini",
      model: "gemini-model",
      complete: async () => completion,
    }),
  ]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: chatInput,
  });
  const attempts = f.events.filter((event) => event.kind === "attempt");

  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    attempts.map((event) => [event.ordinal, event.provider, event.status]),
    [
      [1, "openai", "error"],
      [2, "openai", "error"],
      [3, "gemini", "success"],
    ],
  );
  assert.equal(new Set(attempts.map((event) => event.attemptId)).size, 3);
  assert.equal(
    f.events.filter(
      (event) => event.kind === "budget" && event.status === "uncertain",
    ).length,
    2,
  );
  assert.equal(f.events.filter((event) => event.kind === "request").length, 1);
});

test("authentication, JSON and budget rejection produce terminal request events", async (t) => {
  const f = setup(undefined, liveBudgetStore(0n));

  t.after(() => f.client.close());

  assert.equal(
    (
      await f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        payload: chatInput,
      })
    ).statusCode,
    401,
  );
  assert.equal(
    (
      await f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        headers: { ...f.headers, "content-type": "application/json" },
        rawBody: "{",
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        headers: f.headers,
        payload: chatInput,
      })
    ).statusCode,
    429,
  );

  assert.deepEqual(
    f.events
      .filter((event) => event.kind === "request")
      .map((event) => event.httpStatus),
    [401, 400, 429],
  );
  assert.equal(
    f.events.find((event) => event.kind === "attempt")?.errorCode,
    "budget_exhausted",
  );
  assert.equal(
    f.events.find((event) => event.httpStatus === 401)?.teamId,
    undefined,
  );
});

test("throwing trace sink cannot change successful inference or budget settlement", async (t) => {
  const budget = liveBudgetStore();
  const providers = [fakeProvider()];
  const f = chatFixture(
    providers,
    false,
    undefined,
    undefined,
    60,
    budget.store,
    syntheticBudgetConfig(providers),
    {
      emit: () => {
        throw new Error("private sink error");
      },
    },
  );

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: chatInput,
  });

  assert.equal(response.statusCode, 200);
  assert.equal(budget.spentTokens(), 12n);
});

test("partial SSE failure is traced as failure despite HTTP 200", async (t) => {
  const f = setup([
    fakeProvider({
      stream: async function* () {
        yield {
          id: "fixture",
          object: "chat.completion.chunk",
          created: 1,
          model: "model",
          choices: [
            { index: 0, delta: { content: "Hello" }, finish_reason: null },
          ],
        };
        throw new Error("private upstream body");
      },
    }),
  ]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: { ...chatInput, stream: true },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(
    f.events.find((event) => event.kind === "request")?.status,
    "error",
  );
  assert.equal(
    f.events.find((event) => event.kind === "attempt")?.status,
    "error",
  );
  assert.doesNotMatch(JSON.stringify(f.events), /private upstream/);
});

test("stuck trace transport never holds an HTTP response or its budget settlement", async (t) => {
  const { createTraceProducer } =
    await import("../src/tracing/trace-producer.js");
  let sends = 0;
  const producer = createTraceProducer(
    {
      send: async () => {
        sends += 1;
        return new Promise(() => undefined);
      },
    },
    {
      capacity: 10,
      maxAgeMs: 30000,
      intervalMs: 5,
      publishTimeoutMs: 1000,
      stream: "tomato:test:blocked",
      maxLength: 100,
    },
  );
  const budget = liveBudgetStore();
  const providers = [fakeProvider()];
  const f = chatFixture(
    providers,
    false,
    undefined,
    undefined,
    60,
    budget.store,
    syntheticBudgetConfig(providers),
    producer,
  );

  t.after(() => {
    producer.close();
    return f.client.close();
  });

  const result = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: chatInput,
  });

  assert.equal(result.statusCode, 200);
  assert.equal(budget.spentTokens(), 12n);
  assert.ok(producer.snapshot().queued > 0);
  assert.ok(sends <= 1);
});

test("interleaved requests retain their own trace and attempt correlation", async (t) => {
  const f = setup();

  t.after(() => f.client.close());

  const results = await Promise.all(
    Array.from({ length: 6 }, () =>
      f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        headers: f.headers,
        payload: chatInput,
      }),
    ),
  );

  assert.equal(
    new Set(results.map((response) => response.headers["x-request-id"])).size,
    6,
  );

  for (const response of results) {
    const events = f.events.filter(
      (event) => event.requestId === response.headers["x-request-id"],
    );

    assert.equal(events.length, 3);
    assert.equal(
      events.find((event) => event.kind === "attempt")?.attemptId,
      events.find((event) => event.kind === "budget")?.attemptId,
    );
    assert.equal(events.find((event) => event.kind === "attempt")?.ordinal, 1);
  }
});

test("client disconnect emits one cancelled request and retains unknown budget metadata", async (t) => {
  const { setTimeout: sleep } = await import("node:timers/promises");
  let finish: () => void = () => undefined;
  const finalized = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const events: TraceEvent[] = [];
  const providers = [
    fakeProvider({
      stream: async function* (_request, signal) {
        yield {
          id: "fixture",
          object: "chat.completion.chunk",
          created: 1,
          model: "model",
          choices: [
            { index: 0, delta: { content: "Hello" }, finish_reason: null },
          ],
        };
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          else
            signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        signal?.throwIfAborted();
      },
    }),
  ];
  const f = chatFixture(
    providers,
    false,
    undefined,
    undefined,
    60,
    liveBudgetStore().store,
    syntheticBudgetConfig(providers),
    {
      emit: (event) => {
        events.push(event);
        if (
          events.some((item) => item.kind === "request") &&
          events.some((item) => item.kind === "budget")
        )
          finish();
      },
    },
  );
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
      body: JSON.stringify({ ...chatInput, stream: true }),
      signal: controller.signal,
    },
  );
  assert.equal(response.headers.get("x-tomato-provider"), "openai");

  const reader = response.body!.getReader();

  await reader.read();
  controller.abort();
  await reader.cancel().catch(() => undefined);
  await Promise.race([
    finalized,
    sleep(1000).then(() => {
      throw new Error("Trace completion missing");
    }),
  ]);

  assert.equal(events.filter((event) => event.kind === "request").length, 1);
  assert.equal(
    events.find((event) => event.kind === "request")?.status,
    "cancelled",
  );
  assert.equal(
    events.find((event) => event.kind === "request")?.provider,
    "openai",
  );
  assert.equal(
    events.find((event) => event.kind === "budget")?.status,
    "uncertain",
  );
});

test("Express route casing/trailing slash and query contents cannot bypass tracing or leak URLs", async (t) => {
  const f = setup();

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/V1/CHAT/COMPLETIONS/?email=private@example.com",
    headers: f.headers,
    payload: chatInput,
  });

  assert.equal(response.statusCode, 200);
  assert.equal(f.events.filter((event) => event.kind === "request").length, 1);
  assert.doesNotMatch(
    JSON.stringify(f.events),
    /private@example|email=|COMPLETIONS/,
  );
});

test("empty streamed attempts are unavailable errors while existing retries/fallback recover", async (t) => {
  const f = setup([
    fakeProvider({
      stream: async function* () {
        yield* [];
      },
    }),
    fakeProvider({ name: "gemini", model: "gemini-model" }),
  ]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: { ...chatInput, stream: true },
  });
  const attempts = f.events.filter((event) => event.kind === "attempt");

  assert.equal(response.statusCode, 200);
  assert.match(response.body, /\[DONE\]/);
  assert.deepEqual(
    attempts.map((event) => [event.provider, event.status, event.errorCode]),
    [
      ["openai", "error", "provider_unavailable"],
      ["openai", "error", "provider_unavailable"],
      ["gemini", "success", undefined],
    ],
  );
  assert.equal(attempts[0]?.firstChunkMs, undefined);
  assert.equal(
    f.events.find((event) => event.kind === "request")?.status,
    "success",
  );
});

test("session UUID tags every authenticated event and ignores invalid or anonymous header values", async (t) => {
  const f = setup();
  const sessionId = "85ca8672-9305-4ecb-853a-e4c1d26d473d";

  t.after(() => f.client.close());

  const request = (headers: Record<string, string>) =>
    f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      payload: chatInput,
      headers,
    });

  const valid = await request({
    ...f.headers,
    "x-tomato-session-id": sessionId.toUpperCase(),
  });
  const events = f.events.filter(
    (event) => event.requestId === valid.headers["x-request-id"],
  );

  assert.equal(valid.statusCode, 200);
  assert.ok(events.some((event) => event.kind === "attempt"));
  assert.ok(events.some((event) => event.kind === "budget"));
  assert.ok(
    events.every((event) => event.teamId && event.sessionId === sessionId),
  );

  const invalid = await request({
    ...f.headers,
    "x-tomato-session-id": "private@example.com",
  });
  const duplicate = await request({
    ...f.headers,
    "x-tomato-session-id": sessionId + "," + sessionId,
  });
  const anonymous = await request({ "x-tomato-session-id": sessionId });

  assert.equal(invalid.statusCode, 200);
  assert.equal(duplicate.statusCode, 200);
  assert.equal(anonymous.statusCode, 401);

  for (const response of [invalid, duplicate, anonymous]) {
    const untagged = f.events.filter(
      (event) => event.requestId === response.headers["x-request-id"],
    );

    assert.ok(untagged.length);
    assert.ok(untagged.every((event) => event.sessionId === undefined));
  }

  assert.doesNotMatch(JSON.stringify(f.events), /private@example/);
});
