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
