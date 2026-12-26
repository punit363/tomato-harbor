import assert from "node:assert/strict";
import { test } from "node:test";
import { createConfiguredEmbeddings } from "../src/embeddings/configured-embeddings.js";
import { readConfig } from "../src/config.js";
import {
  embeddingCode,
  embeddingKey,
  fixture,
  values,
} from "./embedding.fixtures.js";

const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:";

test("Gemini embeddings count tokens before using effective native fields, fixed endpoints and header-only credentials", async () => {
  const f = fixture();
  const input = "  रिफंड कब मिलेगा?\n";
  const result = await f.service.embed(input);

  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0]!.url, endpoint + "countTokens");
  assert.equal(f.calls[1]!.url, endpoint + "embedContent");
  assert.deepEqual(JSON.parse(String(f.calls[0]!.init.body)), {
    contents: [{ parts: [{ text: input }] }],
  });
  assert.deepEqual(JSON.parse(String(f.calls[1]!.init.body)), {
    model: "models/gemini-embedding-001",
    content: { parts: [{ text: input }] },
    taskType: "SEMANTIC_SIMILARITY",
    outputDimensionality: 768,
  });

  for (const call of f.calls) {
    assert.equal(
      new Headers(call.init.headers).get("x-goog-api-key"),
      embeddingKey,
    );
    assert.equal(call.init.method, "POST");
    assert.equal(call.init.redirect, "error");
    assert.doesNotMatch(call.url, new RegExp(embeddingKey));
  }

  assert.equal(result.vector.length, 768);
  assert.ok(Math.abs(Math.hypot(...result.vector) - 1) < 1e-12);
  assert.equal(result.countedInputTokens, 7);
  assert.equal(result.profileId, f.service.profile.id);
  assert.ok(result.durationMs >= 0);
});

test("profile identity is immutable and independent of credentials; no chat-model configuration is required", () => {
  const first = fixture();
  const second = fixture(undefined, { apiKey: "another-synthetic-key" });

  assert.deepEqual(first.service.profile, second.service.profile);
  assert.match(first.service.profile.id, /^embedding-v1-[a-f0-9]{64}$/);
  assert.throws(() =>
    Object.assign(first.service.profile, { dimensions: 3072 }),
  );
  assert.doesNotMatch(
    JSON.stringify(first.service.profile),
    /synthetic-server/,
  );
  assert.equal(createConfiguredEmbeddings(readConfig({})), undefined);
  assert.equal(
    createConfiguredEmbeddings(readConfig({ GEMINI_API_KEY: embeddingKey }))
      ?.profile.dimensions,
    768,
  );
  assert.throws(
    () =>
      readConfig({ GEMINI_EMBEDDING_MODEL: "https://private-key@other-host" }),
    (error) =>
      error instanceof Error &&
      error.message ===
        "Invalid gateway configuration fields: GEMINI_EMBEDDING_MODEL",
  );
});

test("empty/oversized/PII/unsafe inputs never leave the process or consume an embedding call", async () => {
  for (const [input, code] of [
    ["", "embedding_input_invalid"],
    ["  \n", "embedding_input_invalid"],
    [null, "embedding_input_invalid"],
    ["x".repeat(16385), "embedding_input_too_long"],
    ["Contact test@example.com", "embedding_input_ineligible"],
    ["Call 9876543210", "embedding_input_ineligible"],
    ["Aadhaar 1234 5678 9012", "embedding_input_ineligible"],
    ["PAN ABCDE1234F", "embedding_input_ineligible"],
    ["फोन ९८७६५४३२१०", "embedding_input_ineligible"],
    ["Contact [EMAIL]", "embedding_input_ineligible"],
    ['{"topic":"private","topic":"other"}', "embedding_input_ineligible"],
  ] as const) {
    const f = fixture();

    await assert.rejects(f.service.embed(input as string), embeddingCode(code));
    assert.equal(f.calls.length, 0);
  }
});

test("model-reported input length prevents silent truncation without an embedding request", async () => {
  const f = fixture(async () => Response.json({ totalTokens: 2049 }));

  await assert.rejects(
    f.service.embed("A long question"),
    embeddingCode("embedding_input_too_long"),
  );
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0]!.url, /:countTokens$/);
});

test("missing, nonintegral, nonpositive or unsafe token counts are rejected", async () => {
  for (const count of [
    undefined,
    null,
    "7",
    0,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    const f = fixture(async () => Response.json({ totalTokens: count }));

    await assert.rejects(
      f.service.embed("Hello"),
      embeddingCode("embedding_invalid_response"),
    );
    assert.equal(f.calls.length, 1);
  }
});

test("wrong dimensions, missing, zero and nonfinite vectors are rejected without silent slicing/coercion", async () => {
  for (const response of [
    {},
    { embedding: { values: [] } },
    { embedding: { values: Array(3072).fill(1) } },
    { embedding: { values: Array(768).fill(0) } },
    { embedding: { values: [...values().slice(1), null] } },
    { embedding: { values: [...values().slice(1), "1"] } },
    { embedding: { values: [...values().slice(1), Infinity] } },
  ]) {
    const f = fixture(async (operation) =>
      Response.json(
        operation === "countTokens" ? { totalTokens: 1 } : response,
      ),
    );

    await assert.rejects(
      f.service.embed("Hello"),
      embeddingCode("embedding_invalid_response"),
    );
    assert.equal(f.calls.length, 2);
  }
});

test("L2 normalization remains finite and unit length for extreme finite values", async () => {
  for (const value of [Number.MAX_VALUE, Number.MIN_VALUE]) {
    const f = fixture(async (operation) =>
      Response.json(
        operation === "countTokens"
          ? { totalTokens: 1 }
          : { embedding: { values: Array(768).fill(value) } },
      ),
    );
    const result = await f.service.embed("Hello");

    assert.ok(result.vector.every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...result.vector) - 1) < 1e-12);
  }
});

test("invalid constructor bounds/credentials fail with static errors", () => {
  for (const options of [
    { apiKey: "" },
    { timeoutMs: 0 },
    { timeoutMs: Infinity },
    { timeoutMs: 60001 },
    { maxConcurrent: -1 },
    { maxConcurrent: 33 },
    { maxCallsPerMinute: 1 },
    { maxCallsPerMinute: 1001 },
  ])
    assert.throws(
      () => fixture(undefined, options),
      embeddingCode("embedding_not_configured"),
    );
});
