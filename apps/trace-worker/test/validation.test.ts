import assert from "node:assert/strict";
import { test } from "node:test";
import { persistTraceMessage } from "../src/process-message.js";
import { readWorkerConfig } from "../src/config.js";
import { fixture, message } from "./worker.fixtures.js";

for (const [fields, reason] of [
  [["other", "private"], "invalid_fields"],
  [["event", "{}", "event", "{}"], "invalid_fields"],
  [["event", "private{"], "invalid_json"],
  [["event", "x".repeat(8193)], "oversized_payload"],
  [["event", "null"], "invalid_event"],
] as const) {
  test(`rejects ${reason} using only hash/IDs`, async () => {
    const f = fixture();

    await persistTraceMessage(
      { id: "1-0", fields: [...fields] },
      f.store,
      "stream",
    );

    assert.equal(f.records.size, 0);
    assert.equal(f.rejections[0]?.reason, reason);
    assert.doesNotMatch(JSON.stringify(f.rejections), /private/);
  });
}

test("shared contract rejects an unknown raw field at consumer validation", async () => {
  const f = fixture();
  const input = message();
  const event = JSON.parse(input.fields[1]!);

  event.prompt = "private customer text";
  input.fields[1] = JSON.stringify(event);
  await persistTraceMessage(input, f.store, "stream");

  assert.equal(f.rejections[0]?.reason, "invalid_event");
});

test("worker configuration requires private dependencies and hides connection credentials", () => {
  for (const env of [
    { DATABASE_URL: "private-invalid-url", REDIS_URL: "redis://localhost" },
    {},
    {
      DATABASE_URL: "https://private:secret@host",
      REDIS_URL: "redis://localhost",
    },
    {
      DATABASE_URL: "postgres://localhost/db",
      REDIS_URL: "https://private:secret@host",
    },
  ]) {
    assert.throws(() => readWorkerConfig(env), {
      message: "Trace worker requires valid DATABASE_URL and REDIS_URL",
    });
  }

  const env = {
    DATABASE_URL: "postgres://localhost/db",
    REDIS_URL: "redis://localhost",
  };

  assert.notEqual(
    readWorkerConfig(env).consumer,
    readWorkerConfig(env).consumer,
  );
});

test("metadata identity fields cannot smuggle arbitrary contact strings", async () => {
  const f = fixture();
  const input = message();
  const event = JSON.parse(input.fields[1]!);

  event.teamId = "private@example.com";
  input.fields[1] = JSON.stringify(event);
  await persistTraceMessage(input, f.store, "stream");

  assert.equal(f.records.size, 0);
  assert.equal(f.rejections[0]?.reason, "invalid_event");
  assert.doesNotMatch(JSON.stringify(f.rejections), /private@example/);
});

test("worker accepts extended attribution while retaining the strict metadata boundary", async () => {
  const f = fixture();
  const input = message();
  const original = JSON.parse(input.fields[1]!);
  const event = {
    ...original,
    requestedModelHash: "a".repeat(64),
    preferredProvider: "openai",
    preferredModelHash: "b".repeat(64),
    provider: "gemini",
    modelHash: "c".repeat(64),
    responseModelHash: "d".repeat(64),
    fallback: true,
    fallbackAttempted: true,
    routeAttempts: 2,
  };

  await persistTraceMessage(message(event), f.store, "stream");

  assert.equal(f.records.size, 1);
  assert.equal(f.rejections.length, 0);
  assert.deepEqual(JSON.parse(f.records.get(event.eventId)!), event);
});

test("raw provider/model attribution and unbounded counters cannot enter persistence through the worker", async () => {
  for (const invalid of [
    { requestedModelHash: "private@example.com" },
    { preferredProvider: "private@example.com" },
    { responseModelHash: "private model" },
    { fallback: "true" },
    { routeAttempts: -1 },
    { routeAttempts: 1.5 },
  ]) {
    const f = fixture();
    const input = message();
    const event = { ...JSON.parse(input.fields[1]!), ...invalid };

    await persistTraceMessage(message(event), f.store, "stream");

    assert.equal(f.records.size, 0);
    assert.equal(f.rejections[0]?.reason, "invalid_event");
    assert.doesNotMatch(
      JSON.stringify(f.rejections),
      /private@example|private model/,
    );
  }
});

test("PII trace metadata accepts only bounded category counts, status and version", async () => {
  const f = fixture();
  const raw = JSON.parse(message().fields[1]!);
  const event = {
    ...raw,
    piiVersion: "patterns-v1",
    piiStatus: "redacted",
    redactions: { email: 1, phone: 2, aadhaar: 0, pan: 0 },
  };

  await persistTraceMessage(message(event), f.store, "stream");

  assert.deepEqual(JSON.parse(f.records.get(event.eventId)!), event);

  for (const invalid of [
    { redactions: { email: "test@example.com", phone: 0, aadhaar: 0, pan: 0 } },
    { redactions: { email: -1, phone: 0, aadhaar: 0, pan: 0 } },
    { redactions: { email: 1.5, phone: 0, aadhaar: 0, pan: 0 } },
    { redactions: { email: 1000001, phone: 0, aadhaar: 0, pan: 0 } },
    {
      redactions: {
        email: 0,
        phone: 0,
        aadhaar: 0,
        pan: 0,
        matched: "test@example.com",
      },
    },
    { piiVersion: "test@example.com" },
    { piiStatus: "test@example.com" },
  ]) {
    const rejected = fixture();

    await persistTraceMessage(
      message({ ...event, ...invalid }),
      rejected.store,
      "stream",
    );

    assert.equal(rejected.records.size, 0);
    assert.equal(rejected.rejections[0]?.reason, "invalid_event");
    assert.doesNotMatch(JSON.stringify(rejected.rejections), /test@example/);
  }
});

test("topic traces admit only bounded revisions and finite outcomes, never matched phrases", async () => {
  const input = JSON.parse(message().fields[1]!);
  const event = {
    ...input,
    topicsVersion: "literal-v1",
    topicsRevision: 2,
    topicsStatus: "blocked",
  };
  const f = fixture();

  await persistTraceMessage(message(event), f.store, "stream");

  assert.deepEqual(JSON.parse(f.records.get(event.eventId)!), event);

  for (const invalid of [
    { topicsStatus: "private phrase" },
    { topicsRevision: -1 },
    { topicsRevision: 1.5 },
    { topicsRevision: 2147483648 },
    { topicsVersion: "private phrase" },
    { matchedPhrase: "private phrase" },
  ]) {
    const rejected = fixture();

    await persistTraceMessage(
      message({ ...event, ...invalid }),
      rejected.store,
      "stream",
    );

    assert.equal(rejected.records.size, 0);
    assert.equal(rejected.rejections[0]?.reason, "invalid_event");
    assert.doesNotMatch(JSON.stringify(rejected.rejections), /private phrase/);
  }
});

test("schema validation observations admit only finite outcomes and validator versions", async () => {
  const input = JSON.parse(message().fields[1]!);
  const event = {
    ...input,
    schemaValidatorVersion: "ajv8-draft7-v1",
    schemaValidation: "valid",
  };
  const f = fixture();

  await persistTraceMessage(message(event), f.store, "stream");

  assert.deepEqual(JSON.parse(f.records.get(event.eventId)!), event);

  for (const invalid of [
    { schemaValidation: "private-output" },
    { schemaValidation: null },
    { schemaValidatorVersion: "private-output" },
    { schemaErrors: ["private-output"] },
  ]) {
    const rejected = fixture();

    await persistTraceMessage(
      message({ ...event, ...invalid }),
      rejected.store,
      "stream",
    );

    assert.equal(rejected.records.size, 0);
    assert.equal(rejected.rejections[0]?.reason, "invalid_event");
    assert.doesNotMatch(JSON.stringify(rejected.rejections), /private-output/);
  }
});

test("repair observations admit finite purpose/outcome values without validation diagnostics", async () => {
  const input = JSON.parse(message().fields[1]!);
  const event = {
    ...input,
    attemptPurpose: "schema_repair",
    schemaRepairVersion: "single-v1",
    schemaRepairStatus: "succeeded",
    schemaRepairDurationMs: 42.5,
  };
  const f = fixture();

  await persistTraceMessage(message(event), f.store, "stream");

  assert.deepEqual(JSON.parse(f.records.get(event.eventId)!), event);

  for (const invalid of [
    { attemptPurpose: "private-answer" },
    { schemaRepairVersion: "private-answer" },
    { schemaRepairStatus: "private-answer" },
    { schemaRepairDurationMs: -1 },
    { schemaRepairDurationMs: 300001 },
    { invalidAnswer: "private-answer" },
    { validationErrors: ["private-answer"] },
  ]) {
    const rejected = fixture();

    await persistTraceMessage(
      message({ ...event, ...invalid }),
      rejected.store,
      "stream",
    );

    assert.equal(rejected.records.size, 0);
    assert.equal(rejected.rejections[0]?.reason, "invalid_event");
    assert.doesNotMatch(JSON.stringify(rejected.rejections), /private-answer/);
  }
});
