import assert from "node:assert/strict";
import { test } from "node:test";
import { proxyAdmin } from "../lib/admin-proxy.js";

const headers = { authorization: `Bearer ${"x".repeat(40)}` };

test("proxy only forwards approved paths to fixed server destination and never follows redirects", async () => {
  let calls = 0;
  const transport = (async (url, options) => {
    calls += 1;
    assert.equal(String(url), "http://127.0.0.1:4000/api/admin/teams");
    assert.equal(options?.redirect, "error");
    assert.equal(
      (options?.headers as Record<string, string>).authorization,
      headers.authorization,
    );

    return Response.json({ items: [] });
  }) as typeof fetch;

  const response = await proxyAdmin(
    new Request("http://localhost/api/admin/teams", { headers }),
    ["teams"],
    "http://127.0.0.1:4000",
    transport,
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(
    (
      await proxyAdmin(
        new Request("http://localhost/", { headers }),
        ["..", "secrets"],
        "http://127.0.0.1:4000",
        transport,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await proxyAdmin(
        new Request("http://localhost/"),
        ["teams"],
        "http://127.0.0.1:4000",
        transport,
      )
    ).status,
    401,
  );
  assert.equal(calls, 1);
});

test("proxy hides connection diagnostics and rejects unapproved queries", async () => {
  const transport = (async () => {
    throw new Error("private credentials");
  }) as typeof fetch;
  const response = await proxyAdmin(
    new Request("http://localhost/", { headers }),
    ["teams"],
    "http://127.0.0.1:4000",
    transport,
  );

  assert.equal(response.status, 503);
  assert.equal((await response.text()).includes("credentials"), false);
  assert.equal(
    (
      await proxyAdmin(
        new Request("http://localhost/?target=https://other", { headers }),
        ["teams"],
        "http://127.0.0.1:4000",
        transport,
      )
    ).status,
    400,
  );
});

test("oversized streaming bodies are cancelled before full buffering", async () => {
  let chunks = 0;
  let cancelled = false;
  let calls = 0;
  const stream = new ReadableStream({
    pull(controller) {
      chunks += 1;
      controller.enqueue(new Uint8Array(16384));
    },
    cancel() {
      cancelled = true;
    },
  });
  const request = new Request("http://localhost/", {
    method: "POST",
    headers,
    body: stream,
    duplex: "half",
  } as RequestInit);
  const response = await proxyAdmin(
    request,
    ["teams"],
    "http://127.0.0.1:4000",
    (async () => {
      calls += 1;
      return Response.json({});
    }) as typeof fetch,
  );

  assert.equal(response.status, 413);
  assert.equal(cancelled, true);
  assert.ok(chunks <= 6);
  assert.equal(calls, 0);
});

test("dashboard proxy preserves spend cursors and prevents evaluation writes or duplicate filters", async () => {
  const teamId = "57775273-0e1f-4c5d-bac2-202786d560e3";
  const runId = "47775273-0e1f-4c5d-bac2-202786d560e3";
  const upstream = "http://127.0.0.1:4000";
  const urls: string[] = [];
  const transport = (async (url) => {
    urls.push(String(url));

    return Response.json({ items: [] });
  }) as typeof fetch;

  const report = ["teams", teamId, "evaluations", runId, "report"];
  const spend = ["observability", "spend"];

  assert.equal(
    (
      await proxyAdmin(
        new Request("https://local/", { headers }),
        report,
        upstream,
        transport,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await proxyAdmin(
        new Request(`https://local/?afterTeamId=${teamId}&limit=20`, {
          headers,
        }),
        spend,
        upstream,
        transport,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await proxyAdmin(
        new Request("https://local/", { headers, method: "POST" }),
        report,
        upstream,
        transport,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await proxyAdmin(
        new Request(
          `https://local/?afterTeamId=${teamId}&afterTeamId=${runId}`,
          { headers },
        ),
        spend,
        upstream,
        transport,
      )
    ).status,
    400,
  );
  assert.deepEqual(urls, [
    `${upstream}/api/admin/${report.join("/")}`,
    `${upstream}/api/admin/observability/spend?afterTeamId=${teamId}&limit=20`,
  ]);
});

test("trace search forwards only bounded filters and request details are read-only", async () => {
  const id = "47775273-0e1f-4c5d-bac2-202786d560e3";
  const upstream = "http://127.0.0.1:4000";
  const cursor = "A".repeat(144);
  const calls: string[] = [];

  const transport = (async (url) => {
    calls.push(String(url));

    return Response.json({ items: [] });
  }) as typeof fetch;

  const proxy = async (path: string[], query = "", method = "GET") =>
    proxyAdmin(
      new Request(`https://local/${query}`, { headers, method }),
      path,
      upstream,
      transport,
    );

  const search =
    "?status=error&provider=openai&limit=25&sessionId=" +
    id +
    "&cursor=" +
    cursor;

  assert.equal((await proxy(["traces"], search)).status, 200);
  assert.equal((await proxy(["traces", id])).status, 200);
  assert.equal((await proxy(["traces", id], "", "PUT")).status, 404);
  assert.equal((await proxy(["traces", "a".repeat(36)])).status, 404);
  assert.equal((await proxy(["traces", id], "?provider=openai")).status, 400);
  assert.equal(
    (await proxy(["traces"], "?provider=openai&provider=gemini")).status,
    400,
  );
  assert.equal(
    (await proxy(["traces"], "?cursor=" + "A".repeat(513))).status,
    400,
  );
  assert.equal(
    (await proxy(["observability", "summary"], "?provider=openai")).status,
    400,
  );
  assert.equal(
    (
      await proxyAdmin(
        new Request("https://local/"),
        ["traces"],
        upstream,
        transport,
      )
    ).status,
    401,
  );
  assert.deepEqual(calls, [
    `${upstream}/api/admin/traces${search}`,
    `${upstream}/api/admin/traces/${id}`,
  ]);
});
