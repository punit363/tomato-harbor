import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareSemanticCache } from "../src/cache/semantic-cache.session.js";
import { embeddingProfile } from "../src/embeddings/embedding-profile.js";
import { completion, fakeProvider } from "./chat.fixtures.js";
import {
  fakeSemantic,
  semanticFixture,
  paraphrase,
} from "./semantic-cache.fixtures.js";
import { ProviderError } from "../src/providers/provider-error.js";

for (const stage of ["embed", "search", "put"] as const) {
  test(`optional ${stage} failure preserves inference and hides diagnostics`, async (t) => {
    const semantic = fakeSemantic();
    const fail = async (): Promise<never> => {
      throw new Error("private storage credentials");
    };

    if (stage === "embed") semantic.embeddings.embed = fail;
    else semantic.store[stage] = fail;

    const f = semanticFixture({ semantic });

    t.after(() => f.client.close());

    const response = await f.ask();

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.includes("credentials"), false);
    assert.equal(
      response.headers["x-tomato-semantic-cache"],
      stage === "put" ? "MISS" : "UNAVAILABLE",
    );
  });
}

for (const result of [
  { profileId: `embedding-v1-${"b".repeat(64)}`, vector: [1] },
  { profileId: embeddingProfile.id, vector: [1] },
  { profileId: embeddingProfile.id, vector: Array<number>(768).fill(0) },
  {
    profileId: embeddingProfile.id,
    vector: Array<number>(768).fill(Number.NaN),
  },
]) {
  test("invalid embedding output cannot query or populate semantic storage", async (t) => {
    const semantic = fakeSemantic();

    semantic.embeddings.embed = async () => ({
      ...result,
      durationMs: 1,
      countedInputTokens: 1,
    });

    const f = semanticFixture({ semantic });

    t.after(() => f.client.close());

    assert.equal((await f.ask()).statusCode, 200);
    assert.equal(semantic.queries.length, 0);
    assert.equal(semantic.writes.length, 0);
  });
}

test("fallback success does not populate semantic answers", async (t) => {
  const f = semanticFixture({
    providers: [
      fakeProvider({
        complete: async () => {
          throw new ProviderError("provider_unavailable", true, 503);
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => ({ ...completion, model: "gemini-model" }),
      }),
    ],
  });

  t.after(() => f.client.close());

  assert.equal((await f.ask()).statusCode, 200);
  assert.equal(f.semantic.writes.length, 0);
});

test("semantic lookup deadline aborts embedding transport and cannot populate late results", async () => {
  const semantic = fakeSemantic();
  let observed: AbortSignal | undefined;

  semantic.embeddings.embed = (_text, signal) => {
    observed = signal;

    return new Promise(() => {});
  };

  const start = performance.now();
  const result = await prepareSemanticCache(
    {
      teamId: "test",
      contextHash: "a".repeat(64),
      intent: "refund-timing",
      text: "How long does a refund take?",
    },
    semantic,
    new AbortController().signal,
  );

  assert.equal(result.hit, null);
  assert.equal(result.unavailable, true);
  assert.equal(observed?.aborted, true);
  assert.ok(performance.now() - start < 4000);
  assert.equal(semantic.queries.length, 0);
});

test("client cancellation during embedding prevents vector lookup and cache population", async (t) => {
  const semantic = fakeSemantic();
  let started!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  let observed: AbortSignal | undefined;

  semantic.embeddings.embed = (_text, signal) => {
    observed = signal;
    started();

    return new Promise(() => {});
  };

  const controller = new AbortController();
  const pending = prepareSemanticCache(
    {
      teamId: "test",
      contextHash: "a".repeat(64),
      intent: "refund-timing",
      text: "How long does a refund take?",
    },
    semantic,
    controller.signal,
  );

  t.after(() => controller.abort());

  await entered;
  controller.abort();

  const result = await pending;

  await result.save({ model: "synthetic-model", content: "Safe answer" });

  assert.equal(result.hit, null);
  assert.equal(observed?.aborted, true);
  assert.equal(semantic.queries.length, 0);
  assert.equal(semantic.writes.length, 0);
});

test("semantic hit does not promote or extend the underlying cache lifetime", async (t) => {
  const f = semanticFixture();

  t.after(() => f.client.close());

  await f.ask();

  const before = [...f.semantic.rows.values()][0]!.expiresAt.getTime();

  await f.ask(paraphrase);
  await f.ask(paraphrase);

  assert.equal([...f.semantic.rows.values()][0]!.expiresAt.getTime(), before);
  assert.equal(f.semantic.rows.size, 1);
  assert.equal(f.cache.writes.length, 1);
});
