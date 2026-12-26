import assert from "node:assert/strict";
import { test } from "node:test";
import { faq } from "./exact-cache.fixtures.js";
import { semanticFixture, paraphrase } from "./semantic-cache.fixtures.js";

for (const payload of [
  {
    ...faq,
    messages: [{ role: "user", content: "What is my refund status?" }],
  },
  { ...faq, messages: [{ role: "user", content: "Refund order 193" }] },
  {
    ...faq,
    messages: [{ role: "user", content: "How long does a refund not take?" }],
  },
  {
    ...faq,
    messages: [
      { role: "user", content: "Contact test@example.com about refunds" },
    ],
  },
  {
    ...faq,
    messages: [
      { role: "system", content: "Customer-specific context" },
      ...faq.messages,
    ],
  },
  { ...faq, stream: true },
  { ...faq, tools: [] },
  { ...faq, response_format: { type: "text" } },
]) {
  test(`unsafe/ineligible semantic request bypass: ${JSON.stringify(payload)}`, async (t) => {
    const f = semanticFixture();

    t.after(() => f.client.close());

    const response = await f.ask(payload);

    assert.equal(response.headers["x-tomato-semantic-cache"], "BYPASS");
    assert.equal(f.semantic.embedded.length, 0);
    assert.equal(f.semantic.queries.length, 0);
  });
}

for (const header of [
  "x-tomato-chaos",
  "x-tomato-eval",
  "x-tomato-cache",
  "x-tomato-session-id",
  "x-tomato-shadow",
]) {
  test(`diagnostic marker ${header} bypasses semantic work`, async (t) => {
    const f = semanticFixture();

    t.after(() => f.client.close());

    await f.ask(faq, { [header]: "bypass" });

    assert.equal(f.semantic.embedded.length, 0);
  });
}

for (const invalid of [
  { teamId: "12345678-1234-4234-8234-123456789abc" },
  { profileId: `embedding-v1-${"b".repeat(64)}` },
  { contextHash: "b".repeat(64) },
  { intent: "refund-policy" },
  { similarity: 0.93 },
  { similarity: Number.NaN },
  { expiresAt: new Date(1) },
  { createdAt: new Date(Date.now() + 1000000) },
  { content: "Contact test@example.com" },
]) {
  test(`loaded semantic answer is revalidated: ${JSON.stringify(invalid)}`, async (t) => {
    const f = semanticFixture();

    t.after(() => f.client.close());

    await f.ask();

    const { vector: unused, ...row } = [...f.semantic.rows.values()][0]!;

    assert.equal(unused.length, 768);

    f.semantic.store.search = async () => [
      { ...row, similarity: 1, ...invalid } as typeof row & {
        similarity: number;
      },
    ];

    assert.equal(
      (await f.ask(paraphrase)).headers["x-tomato-semantic-cache"],
      "MISS",
    );
  });
}

test("current policy revisions isolate semantic answers and blocking still precedes embeddings", async (t) => {
  let revision = 0;
  let blocked = false;
  const f = semanticFixture({
    topics: {
      get: async (teamId) => ({
        teamId,
        revision,
        updatedAt: null,
        topics: blocked
          ? [{ id: "refund", phrases: ["refund", "refunds"] }]
          : [],
      }),
      configure: async () => {
        throw new Error("Unused");
      },
    },
  });

  t.after(() => f.client.close());

  await f.ask();

  revision = 1;

  assert.equal(
    (await f.ask(paraphrase)).headers["x-tomato-semantic-cache"],
    "MISS",
  );

  revision = 2;
  blocked = true;

  assert.equal((await f.ask(paraphrase)).statusCode, 403);
  assert.equal(f.semantic.embedded.length, 2);
});
