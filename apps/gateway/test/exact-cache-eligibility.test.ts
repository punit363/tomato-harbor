import assert from "node:assert/strict";
import { test } from "node:test";
import { completion, fakeProvider } from "./chat.fixtures.js";
import { exactFixture, faq } from "./exact-cache.fixtures.js";

const bypassHeaders: Record<string, string>[] = [
  { "x-tomato-eval": "true" },
  { "x-tomato-shadow": "true" },
  { "x-tomato-session-id": "customer-one" },
  { "x-tomato-cache": "bypass" },
  { "cache-control": "no-cache" },
  { "cache-control": "no-store" },
  { "cache-control": "max-age=0" },
  { "x-tomato-chaos": "fail-provider=openai" },
];

for (const headers of bypassHeaders) {
  test(`diagnostic/session/cache-control bypass ${JSON.stringify(headers)}`, async (t) => {
    const f = exactFixture();

    t.after(() => f.client.close());

    await f.ask();

    const response = await f.ask(faq, headers);

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["x-tomato-cache"], "BYPASS");
    assert.equal(f.cache.reads.length, 1);
    assert.equal(f.cache.writes.length, 1);
  });
}

for (const payload of [
  { ...faq, stream: true },
  { ...faq, tools: [] },
  { ...faq, response_format: { type: "text" } },
  { ...faq, user: "customer-one" },
  {
    ...faq,
    messages: [{ role: "system", content: "You are helpful" }, ...faq.messages],
  },
  {
    ...faq,
    messages: [
      ...faq.messages,
      { role: "assistant", content: "Hello" },
      ...faq.messages,
    ],
  },
  {
    ...faq,
    messages: [{ role: "user", content: "What is my refund status?" }],
  },
  { ...faq, messages: [{ role: "user", content: "Refund order 123" }] },
  {
    ...faq,
    messages: [{ role: "user", content: "My email is test@example.com" }],
  },
]) {
  test(`ineligible request bypasses Redis: ${JSON.stringify(payload)}`, async (t) => {
    const f = exactFixture();

    t.after(() => f.client.close());

    const response = await f.ask(payload);

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["x-tomato-cache"], "BYPASS");
    assert.equal(f.cache.reads.length, 0);
    assert.equal(f.cache.writes.length, 0);
  });
}

for (const result of [
  {
    ...completion,
    choices: [{ ...completion.choices[0]!, finish_reason: "length" as const }],
  },
  {
    ...completion,
    choices: [
      {
        ...completion.choices[0]!,
        message: {
          role: "assistant" as const,
          content: "Contact test@example.com",
          refusal: null,
        },
      },
    ],
  },
  {
    ...completion,
    choices: [
      {
        ...completion.choices[0]!,
        message: {
          role: "assistant" as const,
          content: "No",
          refusal: "Cannot answer",
        },
      },
    ],
  },
  { ...completion, usage: undefined },
]) {
  test(`unsuitable provider response is not cached: ${JSON.stringify(result.choices)}`, async (t) => {
    const f = exactFixture({
      providers: [fakeProvider({ complete: async () => result })],
    });

    t.after(() => f.client.close());

    assert.equal((await f.ask()).statusCode, 200);
    assert.equal(f.cache.writes.length, 0);
  });
}

test("a cached answer is rechecked for PII before it can be served", async (t) => {
  const f = exactFixture();

  t.after(() => f.client.close());

  await f.ask();

  const key = f.cache.reads[0]!;

  f.cache.values.set(key, {
    model: "openai-model",
    content: "Email test@example.com",
  });

  const response = await f.ask();

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["x-tomato-cache"], "MISS");
  assert.equal(response.body.includes("test@example.com"), false);
  assert.equal(f.cache.writes.length, 2);
});

test("enabled chaos bypasses a warm cache and invalid chaos is still rejected", async (t) => {
  const f = exactFixture({
    hooks: true,
    providers: [
      fakeProvider(),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => ({ ...completion, model: "gemini-model" }),
      }),
    ],
  });

  t.after(() => f.client.close());

  await f.ask();

  const forced = await f.ask(faq, { "x-tomato-chaos": "fail-provider=openai" });

  assert.equal(forced.statusCode, 200);
  assert.equal(forced.headers["x-tomato-provider"], "gemini");
  assert.equal(forced.headers["x-tomato-cache"], "BYPASS");
  assert.equal(
    (await f.ask(faq, { "x-tomato-chaos": "invalid" })).statusCode,
    400,
  );
  assert.equal(f.cache.reads.length, 1);
  assert.equal(f.cache.writes.length, 1);
});
