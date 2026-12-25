import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

const gemini = fakeProvider({ name: "gemini", model: "gemini-model" });

test("provider discovery is public only when evaluation hooks are enabled", async (t) => {
  const enabled = chatFixture([fakeProvider(), gemini], true);
  const disabled = chatFixture();

  t.after(() => enabled.client.close());
  t.after(() => disabled.client.close());

  const result = await enabled.client.request("/api/eval/providers");

  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.json(), { providers: ["openai", "gemini"] });
  assert.equal(result.headers["cache-control"], "no-store");
  assert.equal(
    (await disabled.client.request("/api/eval/providers")).statusCode,
    404,
  );
});

test("discovery advertises only configured providers", async (t) => {
  const f = chatFixture([], true);

  t.after(() => f.client.close());

  assert.deepEqual((await f.client.request("/api/eval/providers")).json(), {
    providers: [],
  });
});

for (const failed of ["openai", "gemini"] as const) {
  for (const stream of [false, true]) {
    test(`chaos excludes ${failed} for stream=${stream} without changing later requests`, async (t) => {
      const calls: string[] = [];
      const providers = ["openai", "gemini"].map((name) =>
        fakeProvider({
          name: name as "openai" | "gemini",
          model: `${name}-model`,
          complete: async () => {
            calls.push(name);
            return { ...completion, model: `${name}-model` };
          },
          stream: async function* () {
            calls.push(name);
            yield {
              id: "test",
              object: "chat.completion.chunk",
              created: 1,
              model: `${name}-model`,
              choices: [
                {
                  index: 0,
                  delta: { content: "Hello" },
                  finish_reason: "stop",
                },
              ],
            };
          },
        }),
      );
      const f = chatFixture(providers, true);

      t.after(() => f.client.close());

      const result = await f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        headers: { ...f.headers, "x-tomato-chaos": `fail-provider=${failed}` },
        payload: { ...chatInput, model: `${failed}-model`, stream },
      });

      assert.equal(result.statusCode, 200);
      assert.deepEqual(calls, [failed === "openai" ? "gemini" : "openai"]);

      const normal = await f.client.request({
        method: "POST",
        url: "/v1/chat/completions",
        headers: f.headers,
        payload: { ...chatInput, model: `${failed}-model` },
      });

      assert.equal(normal.statusCode, 200);
      assert.equal(calls.at(-1), failed);
    });
  }
}

test("chaos is ignored while disabled and still requires authentication", async (t) => {
  const f = chatFixture();

  t.after(() => f.client.close());

  const headers = { ...f.headers, "x-tomato-chaos": "fail-provider=openai" };
  const allowed = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers,
    payload: chatInput,
  });
  const denied = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: { "x-tomato-chaos": "fail-provider=openai" },
    payload: chatInput,
  });

  assert.equal(allowed.statusCode, 200);
  assert.equal(denied.statusCode, 401);
});

test("malformed chaos configuration is rejected without echoing its content", async (t) => {
  const f = chatFixture([fakeProvider()], true);

  t.after(() => f.client.close());

  for (const header of [
    "fail-provider=unknown",
    "private@example.com",
    "fail-provider=openai,fail-provider=gemini",
  ]) {
    const result = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { ...f.headers, "x-tomato-chaos": header },
      payload: chatInput,
    });

    assert.equal(result.statusCode, 400);
    assert.equal(result.json().error.code, "invalid_chaos_header");
    assert.ok(!result.body.includes(header));
  }
});

test("failure of the only configured provider returns 503 without invoking it", async (t) => {
  let called = false;
  const f = chatFixture(
    [
      fakeProvider({
        complete: async () => {
          called = true;
          return completion;
        },
      }),
    ],
    true,
  );

  t.after(() => f.client.close());

  const result = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: { ...f.headers, "x-tomato-chaos": "fail-provider=openai" },
    payload: chatInput,
  });

  assert.equal(result.statusCode, 503);
  assert.equal(result.json().error.code, "provider_unavailable");
  assert.equal(called, false);
});
