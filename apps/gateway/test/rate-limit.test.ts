import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createRedisRateLimitStore,
  rateLimitKey,
} from "../src/rate-limits/redis-rate-limit.store.js";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";
import { unavailableRateLimitStore } from "../src/rate-limits/rate-limit.types.js";
import type { RateLimitStore } from "../src/rate-limits/rate-limit.types.js";

const identity = { teamId: "team", keyId: "key", rpm: 10 };

for (const stream of [false, true]) {
  test(`denied stream=${stream} returns JSON 429 before circuit or provider`, async (t) => {
    let consumed = 0;
    const f = chatFixture(
      [
        fakeProvider({
          complete: async () => {
            assert.fail("Provider must not execute");
          },
        }),
      ],
      false,
      {
        acquire: async () => {
          assert.fail("Circuit must not execute");
        },
        settle: async () => assert.fail("No settlement"),
      },
      {
        consume: async (actual) => {
          consumed += 1;
          assert.deepEqual(actual, {
            teamId: "2adf1ca1-a123-4234-9123-12abcdef5678",
            keyId: "3adf1ca1-a123-4234-9123-12abcdef5678",
            rpm: 60,
          });
          return { allowed: false, retryAfterMs: 1001 };
        },
      },
    );

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: { ...chatInput, stream },
    });

    assert.equal(response.statusCode, 429);
    assert.equal(response.headers["retry-after"], "2");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.match(response.headers["content-type"]!, /application\/json/);
    assert.equal(response.json().error.code, "rate_limit_exceeded");
    assert.equal(consumed, 1);
  });
}

test("allowed request consumes one admission across retries and fallback", async (t) => {
  let consumed = 0;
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
        complete: async () => {
          calls += 1;
          return completion;
        },
      }),
    ],
    false,
    undefined,
    {
      consume: async () => {
        consumed += 1;
        return { allowed: true, retryAfterMs: 0 };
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
  assert.equal(consumed, 1);
  assert.equal(calls, 3);
});

for (const rpm of [0, null]) {
  test(`rpm ${rpm} is handled without touching rate storage`, async (t) => {
    const f = chatFixture(
      undefined,
      false,
      undefined,
      { consume: async () => assert.fail("No storage needed") },
      rpm,
    );

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: chatInput,
    });

    assert.equal(response.statusCode, rpm === 0 ? 429 : 200);
    assert.equal(response.headers["retry-after"], undefined);

    if (rpm === 0) assert.match(response.json().error.message, /disabled/);
  });
}

test("unavailable rate storage fails closed without leaking raw errors", async (t) => {
  const f = chatFixture(undefined, false, undefined, {
    consume: async () => {
      throw new Error("redis://secret:password@host");
    },
  });

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: chatInput,
  });

  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, "rate_limit_unavailable");
  assert.equal(response.headers["retry-after"], undefined);
  assert.doesNotMatch(response.body, /secret|password|redis:\/\//);
});

test("unauthenticated requests and non-inference routes do not consume RPM", async (t) => {
  const rates: RateLimitStore = {
    consume: async () => assert.fail("Unexpected admission"),
  };
  const f = chatFixture(undefined, false, undefined, rates);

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
    (await f.client.request({ url: "/v1/auth/me", headers: f.headers }))
      .statusCode,
    200,
  );
  assert.equal((await f.client.request("/healthz")).statusCode, 200);
});

test("store uses server time script, unique members and identity-scoped keys", async () => {
  const calls: string[][] = [];
  const store = createRedisRateLimitStore({
    send: async (command, args) => {
      assert.equal(command, "EVAL");
      calls.push(args);
      return [1, 0];
    },
  });

  assert.deepEqual(await store.consume(identity), {
    allowed: true,
    retryAfterMs: 0,
  });
  await store.consume(identity);

  assert.equal(calls[0]?.[1], "1");
  assert.equal(calls[0]?.[2], rateLimitKey(identity));
  assert.equal(calls[0]?.[3], "10");
  assert.equal(calls[0]?.[4], "60000");
  assert.notEqual(calls[0]?.[5], calls[1]?.[5]);
  assert.notEqual(
    rateLimitKey(identity),
    rateLimitKey({ ...identity, keyId: "other" }),
  );
  assert.notEqual(
    rateLimitKey(identity),
    rateLimitKey({ ...identity, teamId: "other" }),
  );
  assert.match(rateLimitKey(identity), /^tomato:rpm:[a-f0-9]{64}$/);
});

test("zero and unlimited store decisions skip Redis", async () => {
  const store = createRedisRateLimitStore({
    send: async () => assert.fail("Unexpected Redis access"),
  });

  assert.deepEqual(await store.consume({ ...identity, rpm: null }), {
    allowed: true,
    retryAfterMs: 0,
  });
  assert.deepEqual(await store.consume({ ...identity, rpm: 0 }), {
    allowed: false,
    retryAfterMs: 0,
  });
});

for (const invalid of [-1, 1.5, NaN, Infinity, 2147483648]) {
  test(`invalid stored RPM ${invalid} fails closed`, async () => {
    const store = createRedisRateLimitStore({
      send: async () => assert.fail("Invalid limit must not execute"),
    });

    await assert.rejects(
      store.consume({ ...identity, rpm: invalid }),
      /Invalid RPM/,
    );
  });
}

for (const invalid of [
  null,
  [],
  [1],
  [2, 0],
  [1, 5],
  [0, 0],
  [0, -1],
  [0, 60001],
  [0, 1.5],
  ["1", 0],
]) {
  test(`malformed Redis result ${JSON.stringify(invalid)} fails closed`, async () => {
    const store = createRedisRateLimitStore({ send: async () => invalid });

    await assert.rejects(store.consume(identity), /Invalid rate limit/);
  });
}

test("missing limiter configuration rejects finite-rate inference", async (t) => {
  const f = chatFixture(undefined, false, undefined, unavailableRateLimitStore);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: chatInput,
  });

  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, "rate_limit_unavailable");
});

test("parsed schema errors spend a slot but invalid JSON is rejected before admission", async (t) => {
  let calls = 0;
  const f = chatFixture(undefined, false, undefined, {
    consume: async () => {
      calls += 1;
      return { allowed: true, retryAfterMs: 0 };
    },
  });

  t.after(() => f.client.close());

  assert.equal(
    (
      await f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        headers: f.headers,
        payload: {},
      })
    ).statusCode,
    400,
  );
  assert.equal(calls, 1);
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
  assert.equal(calls, 1);
});
