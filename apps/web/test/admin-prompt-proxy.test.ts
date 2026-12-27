import assert from "node:assert/strict";
import { test } from "node:test";
import { proxyAdmin } from "../lib/admin-proxy.js";

const headers = { authorization: `Bearer ${"x".repeat(40)}` };

test("proxy preserves authenticated prompt creation, versioning and promotion", async () => {
  const teamId = "57775273-0e1f-4c5d-bac2-202786d560e3";
  const upstream = "http://127.0.0.1:4000";
  const collection = `teams/${teamId}/prompts`;
  const named = `${collection}/refund-resolution`;
  const writes = [
    ["POST", collection, { name: "refund-resolution", template: "Refund v1" }],
    [
      "POST",
      `${named}/versions`,
      { expectedLatestVersion: 1, template: "Refund v2" },
    ],
    ["PUT", `${named}/production`, { version: 2, expectedRevision: 1 }],
  ] as const;
  const reads = [
    [collection, "?after=previous-prompt"],
    [named, ""],
    [`${named}/versions`, "?after=1"],
    [`${named}/versions/2`, ""],
    [`${named}/production`, ""],
    [`${named}/promotions`, "?after=1"],
  ] as const;
  const forwarded: { url: string; method?: string; body?: BodyInit | null }[] =
    [];

  const transport = (async (url, options) => {
    forwarded.push({
      url: String(url),
      method: options?.method,
      body: options?.body,
    });
    assert.equal(
      (options?.headers as Record<string, string>).authorization,
      headers.authorization,
    );

    return Response.json({ ok: true });
  }) as typeof fetch;

  const send = (
    path: string,
    method: string,
    query = "",
    body?: string,
    authorized = true,
  ) =>
    proxyAdmin(
      new Request(`https://local/api/admin/${path}${query}`, {
        method,
        headers: authorized ? headers : undefined,
        body,
      }),
      path.split("/"),
      upstream,
      transport,
    );

  for (const [method, path, body] of writes) {
    assert.equal(
      (await send(path, method, "", JSON.stringify(body))).status,
      200,
    );
  }

  for (const [path, query] of reads) {
    assert.equal((await send(path, "GET", query)).status, 200);
  }

  assert.equal(
    (await send(`${named}/production`, "PUT", "", "{}", false)).status,
    401,
  );
  assert.equal((await send(named, "DELETE")).status, 404);
  assert.equal(
    (await send(`${named}/versions/2`, "POST", "", "{}")).status,
    404,
  );
  assert.equal((await send(`${collection}/bad%2fname`, "GET")).status, 404);
  assert.equal(
    (await send(`${named}/promotions`, "GET", "?after=1&after=2")).status,
    400,
  );
  assert.equal(
    (await send(`${named}/production`, "GET", "?after=1")).status,
    400,
  );
  assert.equal(
    (await send(collection, "POST", "?after=previous-prompt", "{}")).status,
    400,
  );

  assert.deepEqual(forwarded, [
    ...writes.map(([method, path, body]) => ({
      url: `${upstream}/api/admin/${path}`,
      method,
      body: JSON.stringify(body),
    })),
    ...reads.map(([path, query]) => ({
      url: `${upstream}/api/admin/${path}${query}`,
      method: "GET",
      body: undefined,
    })),
  ]);
});
