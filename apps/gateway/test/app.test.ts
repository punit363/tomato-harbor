import { createHttpClient } from "./http.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";

test("liveness does not claim inference readiness", async (t) => {
  const client = createHttpClient(
    buildApp(readConfig({ LOG_LEVEL: "silent" })),
  );

  t.after(() => client.close());

  const health = await client.request({
    url: "/healthz",
    headers: { "x-request-id": "untrusted-client-id" },
  });

  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: "ok", service: "gateway" });
  assert.match(String(health.headers["x-request-id"]), /^[a-f0-9-]{36}$/);
  const ready = await client.request("/readyz");

  assert.equal(ready.statusCode, 503);
});

test("unknown endpoints do not echo URLs or credentials", async (t) => {
  const client = createHttpClient(
    buildApp(readConfig({ LOG_LEVEL: "silent" })),
  );

  t.after(() => client.close());

  const response = await client.request({
    url: "/secret-contact@example.com",
    headers: { authorization: "Bearer secret" },
  });

  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error.code, "not_found");
  assert.ok(!response.body.includes("secret"));
});

test("unauthenticated bodies are rejected before JSON parsing", async (t) => {
  const client = createHttpClient(
    buildApp(readConfig({ LOG_LEVEL: "silent" })),
  );

  t.after(() => client.close());

  const response = await client.request({
    method: "POST",
    url: "/v1/unknown",
    rawBody: "{broken",
  });

  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error.code, "invalid_api_key");
  assert.equal(response.headers["cache-control"], "no-store");
});

test("parser errors and oversized bodies return sanitized JSON", async (t) => {
  const client = createHttpClient(
    buildApp(readConfig({ LOG_LEVEL: "silent" })),
  );

  t.after(() => client.close());

  const malformed = await client.request({
    method: "POST",
    url: "/unknown",
    rawBody: '{"private-contact":"secret@example.com",broken',
  });

  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.json().error.code, "invalid_request");
  assert.ok(!malformed.body.includes("secret@example.com"));

  const oversized = await client.request({
    method: "POST",
    url: "/unknown",
    payload: { text: "x".repeat(1_048_577) },
  });

  assert.equal(oversized.statusCode, 413);
  assert.equal(oversized.json().error.code, "invalid_request");
});
