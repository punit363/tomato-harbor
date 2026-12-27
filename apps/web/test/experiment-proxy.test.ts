import assert from "node:assert/strict";
import { test } from "node:test";
import { proxyAdmin } from "../lib/admin-proxy.js";

test("experiment discovery and reports use bounded authenticated GETs", async () => {
  const team = "57775273-0e1f-4c5d-bac2-202786d560e3";
  const id = "b74a800f-5f40-49a7-8af5-685490be7857";
  const headers = { authorization: `Bearer ${"x".repeat(40)}` };
  const calls: string[] = [];
  const transport = (async (url, options) => {
    calls.push(String(url));

    assert.equal(options?.method, "GET");
    assert.deepEqual(options?.headers, {
      ...headers,
      "content-type": "application/json",
    });

    return Response.json({ items: [] });
  }) as typeof fetch;

  const send = (
    path: string,
    query: string,
    method = "GET",
    authenticated = true,
  ) =>
    proxyAdmin(
      new Request(`https://local/api/admin/${path}?${query}`, {
        method,
        headers: authenticated ? headers : undefined,
      }),
      path.split("/"),
      "http://gateway:4000",
      transport,
    );
  const scope = `teamId=${team}`;
  const filter = `${scope}&experimentId=${id}`;

  assert.equal((await send("experiments", scope)).status, 200);
  assert.equal((await send("experiments/ab", filter)).status, 200);
  assert.equal((await send("experiments/shadow", filter)).status, 200);
  assert.equal((await send("experiments", filter)).status, 400);
  assert.equal((await send("experiments", scope, "POST")).status, 404);
  assert.equal(
    (await send("experiments/ab", `${filter}&${scope}`)).status,
    400,
  );
  assert.equal(
    (await send("experiments/shadow", filter, "GET", false)).status,
    401,
  );
  assert.deepEqual(calls, [
    `http://gateway:4000/api/admin/experiments?${scope}`,
    `http://gateway:4000/api/admin/experiments/ab?${filter}`,
    `http://gateway:4000/api/admin/experiments/shadow?${filter}`,
  ]);
});
