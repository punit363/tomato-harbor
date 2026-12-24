import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";

test("liveness does not claim inference readiness", async (t) => {
  const app = buildApp(readConfig({ LOG_LEVEL: "silent" }));
  t.after(() => app.close());
  const health = await app.inject({
    url: "/healthz",
    headers: { "x-request-id": "untrusted-client-id" },
  });
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: "ok", service: "gateway" });
  assert.match(String(health.headers["x-request-id"]), /^[a-f0-9-]{36}$/);
  const ready = await app.inject("/readyz");
  assert.equal(ready.statusCode, 503);
});

test("unknown endpoints do not echo URLs or credentials", async (t) => {
  const app = buildApp(readConfig({ LOG_LEVEL: "silent" }));
  t.after(() => app.close());
  const response = await app.inject({
    url: "/secret-contact@example.com",
    headers: { authorization: "Bearer secret" },
  });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error.code, "not_found");
  assert.ok(!response.body.includes("secret"));
});
