import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/demo/api/[...path]/route";
import { guestCookie, guestSessions } from "../lib/guest-session";

test("guest writes use the sandbox credential and destination", async (t) => {
  const origin = "http://localhost:3000";
  const key = "J".repeat(43);
  const previousKey = process.env.JUDGE_ADMIN_API_KEY;
  const previousOrigin = process.env.TOMATO_PUBLIC_ORIGIN;

  process.env.JUDGE_ADMIN_API_KEY = key;
  process.env.TOMATO_PUBLIC_ORIGIN = origin;
  t.after(() => {
    if (previousKey === undefined) delete process.env.JUDGE_ADMIN_API_KEY;
    else process.env.JUDGE_ADMIN_API_KEY = previousKey;

    if (previousOrigin === undefined) delete process.env.TOMATO_PUBLIC_ORIGIN;
    else process.env.TOMATO_PUBLIC_ORIGIN = previousOrigin;
  });

  const fetcher = t.mock.method(
    globalThis,
    "fetch",
    async (target: URL, options: RequestInit) => {
      assert.equal(target.href, "http://judge-gateway:4000/api/admin/teams");
      assert.equal(
        new Headers(options.headers).get("authorization"),
        `Bearer ${key}`,
      );
      assert.equal(options.redirect, "error");

      return Response.json(
        {},
        { status: options.method === "POST" ? 201 : 200 },
      );
    },
  );
  const context = { params: Promise.resolve({ path: ["teams"] }) };
  const request = (method: string, headers?: Record<string, string>) =>
    new NextRequest(origin + "/demo/api/teams", { method, headers });

  assert.equal((await GET(request("GET"), context)).status, 401);

  const cookie = `${guestCookie}=${guestSessions.issue()}`;

  assert.equal((await POST(request("POST", { cookie }), context)).status, 403);
  assert.equal(fetcher.mock.callCount(), 0);

  const headers = { cookie, origin, authorization: "Bearer supplied-header" };

  assert.equal((await GET(request("GET", headers), context)).status, 200);
  assert.equal((await POST(request("POST", headers), context)).status, 201);
  assert.equal(fetcher.mock.callCount(), 2);
});
