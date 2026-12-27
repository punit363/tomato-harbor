import assert from "node:assert/strict";
import { test } from "node:test";
import { proxyRefund } from "../lib/refund-proxy.js";

const token = "tomato_refund=" + "a".repeat(43);
const cookie = token + "; Path=/api/refund; HttpOnly; Secure; SameSite=Strict";
const upstream = "http://127.0.0.1:4002";

test("refund proxy forwards the session cookie and Origin only to the fixed service", async () => {
  const request = new Request("https://tomato.example/api/refund/session", {
    method: "POST",
    body: JSON.stringify({
      customerId: "demo-alex",
      accessCode: "fixture-code",
    }),
    headers: {
      "content-type": "application/json",
      cookie: token + "; admin_secret=hidden",
      origin: "https://tomato.example",
      authorization: "Bearer unrelated",
    },
  });
  const transport = (async (target, options) => {
    const forwarded = new Request(target, options);

    assert.equal(forwarded.url, upstream + "/api/refund/session");
    assert.equal(forwarded.redirect, "error");
    assert.equal(forwarded.headers.get("cookie"), token);
    assert.equal(forwarded.headers.get("origin"), "https://tomato.example");
    assert.equal(forwarded.headers.has("authorization"), false);
    assert.equal((await forwarded.json()).customerId, "demo-alex");

    return Response.json(
      { session: {} },
      { status: 201, headers: { "set-cookie": cookie } },
    );
  }) as typeof fetch;
  const response = await proxyRefund(request, ["session"], upstream, transport);

  assert.equal(response.status, 201);
  assert.equal(response.headers.get("set-cookie"), cookie);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("refund proxy rejects unlisted methods and paths, query strings and oversized bodies locally", async () => {
  let reached = false;
  const transport = (async () => {
    reached = true;
    return Response.json({});
  }) as unknown as typeof fetch;
  const invoke = (
    path: string[],
    url = "https://tomato.example/",
    method = "GET",
    body?: string,
  ) =>
    proxyRefund(
      new Request(url, {
        method,
        body,
        headers: { "content-type": "application/json" },
      }),
      path,
      upstream,
      transport,
    );

  assert.equal((await invoke(["..", "confirm"])).status, 404);
  assert.equal(
    (await invoke(["orders"], "https://tomato.example/", "POST", "{}")).status,
    404,
  );
  assert.equal(
    (
      await invoke(
        ["confirm"],
        "https://tomato.example/?redirect=other",
        "POST",
        "{}",
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await invoke(
        ["messages"],
        "https://tomato.example/",
        "POST",
        "a".repeat(8193),
      )
    ).status,
    413,
  );
  assert.equal(reached, false);
});
