import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { createHttpClient } from "./http.js";
import type { IdentityStore } from "@tomato/database";

test("directory is admin-only and validates cursors before accessing metadata", async (t) => {
  let reads = 0;
  const key = "a".repeat(40);
  const app = buildApp(
    readConfig({ ADMIN_API_KEY: key, LOG_LEVEL: "silent" }),
    {} as IdentityStore,
    [],
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      teams: async () => {
        reads += 1;
        return { items: [], next: null };
      },
      keys: async () => ({ items: [], next: null }),
    },
  );
  const client = createHttpClient(app);

  t.after(() => client.close());

  assert.equal((await client.request("/api/admin/teams")).statusCode, 401);
  assert.equal(
    (
      await client.request({
        url: "/api/admin/teams?after=invalid",
        headers: { authorization: `Bearer ${key}` },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await client.request({
        url: "/api/admin/teams",
        headers: { authorization: `Bearer ${key}` },
      })
    ).statusCode,
    200,
  );
  assert.equal(reads, 1);
});
