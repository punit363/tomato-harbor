import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

test("authentication and validation prevent provider calls", async (t) => {
  let calls = 0;
  const f = chatFixture([
    fakeProvider({
      complete: async () => {
        calls += 1;
        return completion;
      },
    }),
  ]);

  t.after(() => f.client.close());

  const unauthenticated = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    rawBody: "{broken",
  });

  assert.equal(unauthenticated.statusCode, 401);

  for (const payload of [
    null,
    {},
    { ...chatInput, messages: [] },
    { ...chatInput, stream: "true" },
    {
      ...chatInput,
      messages: [{ role: "invalid", content: "private@example.com" }],
    },
    { ...chatInput, stream_options: { include_usage: true } },
    { ...chatInput, arbitrary_sdk_option: true },
  ]) {
    const result = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload,
    });

    assert.equal(result.statusCode, 400);
    assert.ok(!result.body.includes("private@example.com"));
  }

  assert.equal(calls, 0);
});

test("no configured providers returns 503", async (t) => {
  const f = chatFixture([]);

  t.after(() => f.client.close());

  const result = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: chatInput,
  });

  assert.equal(result.statusCode, 503);
  assert.equal(result.json().error.code, "inference_not_configured");
});

for (const [error, status] of [
  [new ProviderError("provider_rate_limited", true, 429, 1200), 429],
  [new ProviderError("provider_timeout", true), 504],
  [new ProviderError("provider_rejected_request", false, 401), 502],
  [new Error("private@example.com"), 502],
] as const) {
  test(`provider failure returns sanitized HTTP ${status}`, async (t) => {
    const f = chatFixture([
      fakeProvider({
        complete: async () => {
          throw error;
        },
      }),
    ]);

    t.after(() => f.client.close());

    const result = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: chatInput,
    });

    assert.equal(result.statusCode, status);
    assert.ok(!result.body.includes("private@example.com"));

    if (status === 429) {
      assert.equal(result.headers["retry-after"], "2");
      assert.equal(result.json().error.type, "rate_limit_error");
    }
  });
}
