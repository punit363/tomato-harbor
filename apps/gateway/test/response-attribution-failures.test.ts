import assert from "node:assert/strict";
import { test } from "node:test";
import { chatInput, chunk, completion, fakeProvider } from "./chat.fixtures.js";
import {
  answeringProvider,
  attributionFixture,
  failingProvider,
} from "./response-attribution.fixtures.js";
import { circuitKey } from "../src/breaker/redis-circuit.store.js";

for (const stream of [false, true]) {
  test(`exhausted stream=${stream} never reports a provider as having served an answer`, async (t) => {
    const f = attributionFixture([
      failingProvider(),
      failingProvider("gemini"),
    ]);

    t.after(() => f.client.close());

    const response = await f.send({ ...chatInput, stream });
    const terminal = f.events.find((event) => event.kind === "request")!;

    assert.equal(response.statusCode, 503);
    assert.equal(response.headers["x-tomato-provider"], undefined);
    assert.equal(response.headers["x-tomato-model-hash"], undefined);
    assert.equal(response.headers["x-tomato-fallback"], undefined);
    assert.equal(terminal.provider, undefined);
    assert.equal(terminal.modelHash, undefined);
    assert.equal(terminal.fallback, undefined);
    assert.equal(terminal.fallbackAttempted, true);
    assert.equal(terminal.routeAttempts, 2);
    assert.equal(terminal.status, "error");
  });
}

test("budget rejection and no configured providers preserve intent without fabricated output attribution", async (t) => {
  let calls = 0;
  const limited = attributionFixture(
    [
      fakeProvider({
        complete: async () => {
          calls += 1;

          return completion;
        },
      }),
    ],
    { tokenLimit: 0n },
  );
  const empty = attributionFixture([]);

  t.after(async () => {
    await limited.client.close();
    await empty.client.close();
  });

  const denied = await limited.send();
  const unavailable = await empty.send();

  assert.equal(calls, 0);
  assert.equal(denied.statusCode, 429);
  assert.equal(denied.headers["x-tomato-provider"], undefined);
  assert.equal(
    limited.events.find((event) => event.kind === "request")?.routeAttempts,
    1,
  );
  assert.equal(unavailable.statusCode, 503);
  assert.equal(unavailable.headers["x-tomato-provider"], undefined);
  assert.equal(
    empty.events.find((event) => event.kind === "request")?.routeAttempts,
    0,
  );
  assert.equal(
    empty.events.find((event) => event.kind === "request")?.preferredProvider,
    undefined,
  );
});

test("authentication and malformed JSON fail before routing metadata is created", async (t) => {
  const f = attributionFixture([answeringProvider("openai")]);

  t.after(() => f.client.close());

  const unauthenticated = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    payload: chatInput,
  });
  const malformed = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: { ...f.headers, "content-type": "application/json" },
    rawBody: "{",
  });

  assert.equal(unauthenticated.statusCode, 401);
  assert.equal(malformed.statusCode, 400);
  assert.ok(
    f.events.every(
      (event) =>
        event.kind === "request" &&
        event.provider === undefined &&
        event.requestedModelHash === undefined,
    ),
  );
  assert.equal(unauthenticated.headers["x-tomato-provider"], undefined);
  assert.equal(malformed.headers["x-tomato-provider"], undefined);
});

for (const stream of [false, true]) {
  test(`chaos exclusion keeps the original preference and reports fallback for stream=${stream}`, async (t) => {
    const f = attributionFixture(
      [answeringProvider("openai"), answeringProvider("gemini")],
      { chaos: true },
    );

    t.after(() => f.client.close());

    const response = await f.send(
      { ...chatInput, stream },
      { "x-tomato-chaos": "fail-provider=openai" },
    );
    const terminal = f.events.find((event) => event.kind === "request")!;

    assert.equal(response.headers["x-tomato-provider"], "gemini");
    assert.equal(response.headers["x-tomato-fallback"], "true");
    assert.equal(response.headers["x-tomato-route-attempts"], "1");
    assert.equal(terminal.preferredProvider, "openai");
    assert.equal(terminal.provider, "gemini");
    assert.equal(terminal.fallbackAttempted, true);
    assert.ok(
      f.events
        .filter((event) => event.kind === "attempt")
        .every((event) => event.provider === "gemini"),
    );
  });
}

test("an open preferred circuit reports the alternate even without a preferred execution event", async (t) => {
  const openai = answeringProvider("openai");
  const f = attributionFixture([openai, answeringProvider("gemini")], {
    circuits: {
      acquire: async (key) =>
        key === circuitKey(openai)
          ? undefined
          : { epoch: "fixture", probe: "" },
      settle: async () => undefined,
    },
  });

  t.after(() => f.client.close());

  const response = await f.send();
  const terminal = f.events.find((event) => event.kind === "request")!;

  assert.equal(response.headers["x-tomato-provider"], "gemini");
  assert.equal(response.headers["x-tomato-fallback"], "true");
  assert.equal(terminal.routeAttempts, 2);
  assert.equal(f.events.filter((event) => event.kind === "attempt").length, 1);
});

test("mid-stream failure retains its serving provider and records an error without starting fallback", async (t) => {
  const f = attributionFixture([
    fakeProvider({
      stream: async function* () {
        yield chunk;

        throw new Error("private upstream error");
      },
    }),
    answeringProvider("gemini"),
  ]);

  t.after(() => f.client.close());

  const response = await f.send({ ...chatInput, stream: true });
  const terminal = f.events.find((event) => event.kind === "request")!;

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["x-tomato-provider"], "openai");
  assert.equal(response.headers["x-tomato-fallback"], "false");
  assert.equal(terminal.provider, "openai");
  assert.equal(terminal.status, "error");
  assert.equal(terminal.routeAttempts, 1);
  assert.equal(terminal.fallbackAttempted, false);
  assert.match(response.body, /"error"/);
  assert.doesNotMatch(response.body, /\[DONE\]|private upstream/);
  assert.ok(
    f.events
      .filter((event) => event.kind === "attempt")
      .every((event) => event.provider === "openai"),
  );
});

test("hidden usage followed by failure cannot fabricate client output attribution or trigger fallback", async (t) => {
  const f = attributionFixture([
    fakeProvider({
      stream: async function* () {
        yield { ...chunk, choices: [], usage: completion.usage };

        throw new Error("private upstream error");
      },
    }),
    answeringProvider("gemini"),
  ]);

  t.after(() => f.client.close());

  const response = await f.send({ ...chatInput, stream: true });
  const terminal = f.events.find((event) => event.kind === "request")!;
  const attempt = f.events.find((event) => event.kind === "attempt")!;

  assert.equal(response.statusCode, 502);
  assert.equal(response.headers["x-tomato-provider"], undefined);
  assert.equal(terminal.provider, undefined);
  assert.equal(terminal.routeAttempts, 1);
  assert.equal(terminal.status, "error");
  assert.equal(attempt.provider, "openai");
  assert.equal(attempt.status, "error");
  assert.ok(attempt.responseModelHash);
});

test("a fallback stream that later fails identifies its source without claiming a successful request", async (t) => {
  const f = attributionFixture([
    failingProvider(),
    fakeProvider({
      name: "gemini",
      model: "gemini-model",
      stream: async function* () {
        yield { ...chunk, model: "gemini-reported-version" };

        throw new Error("private partial failure");
      },
    }),
  ]);

  t.after(() => f.client.close());

  const response = await f.send({ ...chatInput, stream: true });
  const terminal = f.events.find((event) => event.kind === "request")!;

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["x-tomato-provider"], "gemini");
  assert.equal(response.headers["x-tomato-fallback"], "true");
  assert.equal(terminal.provider, "gemini");
  assert.equal(terminal.fallback, true);
  assert.equal(terminal.status, "error");
  assert.equal(terminal.routeAttempts, 2);
  assert.equal(f.budgets.spentTokens(), 0n);
  assert.doesNotMatch(response.body, /\[DONE\]|private partial/);
});

test("usage-only output included by the caller is attributed when emitted", async (t) => {
  const f = attributionFixture([
    fakeProvider({
      stream: async function* () {
        yield { ...chunk, choices: [], usage: completion.usage };
      },
    }),
  ]);

  t.after(() => f.client.close());

  const response = await f.send({
    ...chatInput,
    stream: true,
    stream_options: { include_usage: true },
  });
  const terminal = f.events.find((event) => event.kind === "request")!;

  assert.equal(response.headers["x-tomato-provider"], "openai");
  assert.equal(terminal.provider, "openai");
  assert.equal(terminal.status, "success");
  assert.match(response.body, /"usage"/);
  assert.match(response.body, /\[DONE\]/);
});
