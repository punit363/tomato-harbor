import assert from "node:assert/strict";
import { test } from "node:test";
import { proxyAdmin } from "../lib/admin-proxy.js";

const upstream = "http://gateway:4000";
const headers = { authorization: `Bearer ${"x".repeat(40)}` };

test("operator routes forward only the pricing reads, quotes and producer status", async () => {
  const calls: { url: string; method?: string; body?: BodyInit | null }[] = [];
  const quote = JSON.stringify({
    provider: "openai",
    model: "synthetic-model",
    inputTokens: 1000,
    outputTokens: 100,
  });

  const transport = (async (url, options) => {
    calls.push({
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
    method = "GET",
    options: { body?: string; authenticated?: boolean; query?: string } = {},
  ) =>
    proxyAdmin(
      new Request(`https://local/api/admin/${path}${options.query ?? ""}`, {
        headers: options.authenticated === false ? undefined : headers,
        method,
        body: options.body,
      }),
      path.split("/"),
      upstream,
      transport,
    );

  assert.equal((await send("pricing")).status, 200);
  assert.equal(
    (await send("pricing/quote", "POST", { body: quote })).status,
    200,
  );
  assert.equal((await send("observability/producer")).status, 200);
  assert.equal((await send("pricing", "PUT", { body: quote })).status, 404);
  assert.equal((await send("pricing/quote")).status, 404);
  assert.equal(
    (await send("pricing/quote", "POST", { body: quote, authenticated: false }))
      .status,
    401,
  );
  assert.equal(
    (await send("pricing", "GET", { query: "?after=incorrect" })).status,
    400,
  );
  assert.equal(
    (await send("observability/producer", "GET", { query: "?limit=10" }))
      .status,
    400,
  );

  assert.deepEqual(calls, [
    { url: `${upstream}/api/admin/pricing`, method: "GET", body: undefined },
    { url: `${upstream}/api/admin/pricing/quote`, method: "POST", body: quote },
    {
      url: `${upstream}/api/admin/observability/producer`,
      method: "GET",
      body: undefined,
    },
  ]);
});
