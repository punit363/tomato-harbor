import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { createMcpSession } from "../src/mcp/stdio.js";
import { invokeTool } from "../src/mcp/tools.js";
import { chatFixture } from "./chat.fixtures.js";
import { createHttpClient } from "./http.js";

const readKey = "fixture-mcp-read-only-key-32-characters";
const adminKey = "fixture-administrator-key-32-characters";

test("operator credentials grant only exact analytics reads", async (t) => {
  const { store, client: unused } = chatFixture();
  const config = readConfig({
    MCP_READ_API_KEY: readKey,
    ADMIN_API_KEY: adminKey,
  });
  const client = createHttpClient(buildApp(config, store, []));

  t.after(() => Promise.all([client.close(), unused.close()]));

  const request = (pathname: string, method = "GET", key = readKey) =>
    client.request({
      method,
      url: pathname,
      headers: { authorization: `Bearer ${key}` },
    });

  assert.equal(
    (await request("/api/admin/operator/providers")).statusCode,
    200,
  );
  assert.equal(
    (await request("/api/admin/operator/providers", "POST")).statusCode,
    401,
  );
  assert.equal(
    (await request("/api/admin/operator/providers/")).statusCode,
    401,
  );
  assert.equal(
    (await request("/api/admin/operator/providers", "GET", "incorrect-key"))
      .statusCode,
    401,
  );
  assert.equal((await request("/api/admin/teams")).statusCode, 401);
  assert.equal(
    (await request("/api/admin/pricing/quote", "POST")).statusCode,
    401,
  );
  assert.equal((await request("/v1/auth/me")).statusCode, 401);
  assert.throws(() =>
    readConfig({ MCP_READ_API_KEY: adminKey, ADMIN_API_KEY: adminKey }),
  );
});

test("MCP discovery requires initialization and maps yesterday to a bounded UTC query", async () => {
  const session = createMcpSession(async () => ({ rows: [] }));
  const request = (method: string, id?: number, params?: unknown) =>
    session(JSON.stringify({ jsonrpc: "2.0", method, id, params }));

  const early = await request("tools/list", 1);

  assert.ok(early && "error" in early);
  assert.equal(early.error?.code, -32000);

  await request("initialize", 2, {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  assert.equal(await request("notifications/initialized"), undefined);

  const result = await invokeTool(
    { name: "get_team_spend", arguments: { period: "yesterday" } },
    async (path, query) => {
      assert.equal(path, "team-spend");
      assert.equal(query.get("from"), "2026-12-26T00:00:00.000Z");
      assert.equal(query.get("to"), "2026-12-27T00:00:00.000Z");

      return { items: [] };
    },
    new Date("2026-12-27T06:45:00.000Z"),
  );

  assert.equal(result.content[0]?.text, '{"items":[]}');

  const unsupported = await request("mcp/write", 3);

  assert.ok(unsupported && "error" in unsupported);
  assert.equal(unsupported.error?.code, -32601);
});
