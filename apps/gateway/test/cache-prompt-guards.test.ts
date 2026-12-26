import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCachePrompt } from "../src/cache/cache-prompt.js";
import { semanticFixture } from "./semantic-cache.fixtures.js";
import { prompted, promptHeaders } from "./cache-prompt.fixtures.js";

const invalidHeaders: Record<string, string>[] = [
  { "x-tomato-prompt-id": "public-support" },
  { "x-tomato-prompt-version": "1" },
  { ...promptHeaders, "x-tomato-prompt-version": "0" },
  { ...promptHeaders, "x-tomato-prompt-version": "01" },
  { ...promptHeaders, "x-tomato-prompt-version": "1.0" },
  { ...promptHeaders, "x-tomato-prompt-version": "2147483648" },
  { ...promptHeaders, "x-tomato-prompt-id": "public support" },
  { ...promptHeaders, "x-tomato-prompt-id": "public-support, other" },
];

for (const headers of invalidHeaders) {
  test(`invalid or incomplete prompt labels never fall through to an unversioned cache: ${JSON.stringify(headers)}`, async (t) => {
    const f = semanticFixture();

    t.after(() => f.client.close());

    const response = await f.ask(prompted(), headers);

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["x-tomato-cache"], "BYPASS");
    assert.equal(f.cache.reads.length, 0);
    assert.equal(f.semantic.embedded.length, 0);
  });
}

for (const payload of [
  prompted(undefined, "You are helpful"),
  prompted(undefined, "Customer email is test@example.com"),
  {
    ...prompted(),
    messages: [
      { role: "system", content: "Private customer order" },
      ...prompted().messages,
    ],
  },
  {
    ...prompted(),
    messages: prompted().messages.map((message) => ({
      ...message,
      name: "customer",
    })),
  },
  { ...prompted(), tools: [] },
  { ...prompted(), user: "customer-one" },
]) {
  test(`prompt labels do not authorize unsafe/unsupported context: ${JSON.stringify(payload)}`, async (t) => {
    const f = semanticFixture();

    t.after(() => f.client.close());

    const response = await f.ask(payload, promptHeaders);

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["x-tomato-cache"], "BYPASS");
    assert.equal(f.cache.reads.length, 0);
    assert.equal(f.semantic.embedded.length, 0);
  });
}

test("instruction-bearing requests require explicit prompt labels; the context stores hashes rather than raw instructions", async (t) => {
  const f = semanticFixture();

  t.after(() => f.client.close());

  assert.equal((await f.ask(prompted())).headers["x-tomato-cache"], "BYPASS");

  const { model, ...input } = prompted();
  const resolved = resolveCachePrompt(input, "public-support", "1");

  assert.equal(model, "auto");
  assert.ok(resolved);
  assert.match(resolved.context.instructionsHash, /^[a-f0-9]{64}$/);
  assert.equal(
    JSON.stringify(resolved.context).includes("Answer concisely"),
    false,
  );
  assert.equal(resolveCachePrompt(input, "public-support\n", "1"), null);
  assert.equal(resolveCachePrompt(input, "public-support", "1\n"), null);
});
