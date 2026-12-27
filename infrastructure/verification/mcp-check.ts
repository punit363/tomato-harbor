import assert from "node:assert/strict";
import { createTraceStore } from "../../packages/database/dist/index.js";
import { createWorkerRedis } from "../../apps/trace-worker/src/redis/client.js";
import { createTraceStream } from "../../apps/trace-worker/src/redis/stream.js";
import { createTraceWorker } from "../../apps/trace-worker/src/worker.js";
import { verifyDatabase } from "./database-check.js";
import { root, withDisposableStores } from "./disposable-stores.js";
import { openFixture } from "./gateway-fixture.js";

const rpc = (method: string, id?: number, params?: unknown) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params });

await withDisposableStores(async ({ databaseUrl, redisUrl }) => {
  await verifyDatabase(databaseUrl);

  const fixture = await openFixture(
    databaseUrl,
    redisUrl,
    false,
    false,
    false,
    { ab: [] },
  );
  const traceRedis = createWorkerRedis(redisUrl);

  try {
    const inferenceKey = await fixture.regularKey();
    const chat = await fixture.request("/v1/chat/completions", {
      key: inferenceKey,
      body: {
        model: "auto",
        messages: [{ role: "user", content: "Synthetic MCP spend check" }],
        max_completion_tokens: 4,
      },
    });

    assert.equal(chat.status, 200);
    await chat.body?.cancel();
    await fixture.traces!.flush();

    const worker = createTraceWorker(
      createTraceStream(traceRedis, "mcp-verification"),
      createTraceStore(fixture.db),
    );

    await worker.tick();

    const operator = fixture.operatorKey!;

    assert.equal(
      (await fixture.request("/api/admin/operator/providers")).status,
      401,
    );
    assert.equal(
      (await fixture.request("/api/admin/teams", { key: operator })).status,
      401,
    );
    assert.equal(
      (
        await fixture.request("/api/admin/teams", {
          key: operator,
          body: { name: "Blocked write" },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fixture.request("/api/admin/operator/providers", {
          key: operator,
          body: {},
        })
      ).status,
      401,
    );
    assert.equal(
      (await fixture.request("/v1/auth/me", { key: operator })).status,
      401,
    );
    assert.equal(
      (
        await fixture.request("/api/admin/operator/providers", {
          key: inferenceKey,
        })
      ).status,
      401,
    );

    const names = [
      "get_team_spend",
      "get_provider_health",
      "get_expensive_requests",
      "get_cache_metrics",
      "get_budget_status",
    ];
    const requests = [
      rpc("tools/list", 1),
      rpc("initialize", 2, {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "local-verifier", version: "1" },
      }),
      rpc("notifications/initialized"),
      "a".repeat(66_000),
      rpc("tools/list", 3),
      ...names.map((name, index) => rpc("tools/call", index + 4, { name })),
      rpc("tools/call", 9, {
        name: "get_budget_status",
        arguments: { team_id: "not-a-uuid" },
      }),
      rpc("tools/call", 10, { name: "delete_team" }),
    ];
    const child = Bun.spawn(
      ["bun", "--no-env-file", "apps/gateway/src/mcp/serve.ts"],
      {
        cwd: root,
        env: {
          MCP_READ_API_KEY: operator,
          MCP_GATEWAY_ORIGIN: fixture.origin,
          PATH: process.env.PATH!,
        },
        stdin: new Blob([requests.join("\n") + "\n"]),
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);

    assert.equal(code, 0, stderr);

    const responses = stdout
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));

    assert.equal(responses.length, 11);
    assert.equal(responses.find((x) => x.id === 1).error.code, -32000);
    assert.equal(responses.find((x) => x.id === null).error.code, -32600);
    assert.equal(
      responses.find((x) => x.id === 2).result.protocolVersion,
      "2025-11-25",
    );
    assert.deepEqual(
      responses
        .find((x) => x.id === 3)
        .result.tools.map((tool: { name: string }) => tool.name),
      names,
    );

    const call = (id: number) => {
      const result = responses.find((x) => x.id === id).result;

      assert.ok(!result.isError, result.content[0]?.text);

      return JSON.parse(result.content[0].text);
    };

    assert.equal(call(4).items[0].confirmedNanorupees, "640000");
    assert.deepEqual(
      call(5).items.map((item: { circuit: string }) => item.circuit),
      ["closed", "unobserved"],
    );
    assert.equal(call(6).items[0].requestId, chat.headers.get("x-request-id"));
    assert.ok(call(7).stages);
    assert.equal(call(8).items[0].spentInrNanorupees, "640000");
    assert.equal(responses.find((x) => x.id === 9).result.isError, true);
    assert.equal(responses.find((x) => x.id === 10).result.isError, true);
    assert.ok(!stdout.includes(operator));
    console.log(
      "MCP stdio handshake and all five tool calls passed; the credential could not read other admin data, write, or perform inference.",
    );
  } finally {
    traceRedis.close();
    await fixture.close();
  }
});
