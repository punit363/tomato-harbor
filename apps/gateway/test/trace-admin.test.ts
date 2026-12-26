import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { createHttpClient } from "./http.js";
import { createTraceProducer } from "../src/tracing/trace-producer.js";
import type { IdentityStore } from "@tomato/database";

test("producer counters are available only through existing administrator authorization", async (t) => {
  const admin = "synthetic-trace-admin-key-at-least-32-characters";
  const unused = async (): Promise<never> => {
    throw new Error("Not used");
  };
  const identity: IdentityStore = {
    authenticate: unused,
    createTeam: unused,
    issueKey: unused,
    revokeKey: unused,
    rotateKey: unused,
  };
  const producer = createTraceProducer();
  const client = createHttpClient(
    buildApp(
      readConfig({ LOG_LEVEL: "silent", ADMIN_API_KEY: admin }),
      identity,
      [],
      undefined,
      undefined,
      undefined,
      producer,
    ),
  );
  const url = "/api/admin/observability/producer";

  t.after(() => {
    producer.close();
    return client.close();
  });

  assert.equal((await client.request(url)).statusCode, 401);
  assert.equal(
    (
      await client.request({
        url,
        headers: { authorization: `Bearer tm_${"x".repeat(43)}` },
      })
    ).statusCode,
    401,
  );

  const response = await client.request({
    url,
    headers: { authorization: `Bearer ${admin}` },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.json().capacity, 1000);
  assert.equal(response.json().overflow, 0);
  assert.equal(response.json().published, 0);
  assert.equal(response.json().queued, 0);
});
