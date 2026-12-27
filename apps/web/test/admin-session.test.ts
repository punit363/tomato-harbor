import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "../app/api/admin/session/route";
import {
  GET as readTeams,
  POST as writeTeams,
} from "../app/api/admin/[...path]/route";
import { adminSessionSeconds, createAdminSessions } from "../lib/admin-session";

const authorization = `Bearer ${"fixture-key-".repeat(4)}`;
const origin = "http://localhost:3000";

test("operator sessions expire, rotate, and enforce a bounded capacity", () => {
  let now = 0;
  const sessions = createAdminSessions(() => now);
  const initial = sessions.issue(authorization);

  assert.match(initial ?? "", /^[A-Za-z0-9_-]{43}$/);
  assert.equal(sessions.read(initial), authorization);

  const rotated = sessions.issue(authorization, initial);

  assert.notEqual(rotated, initial);
  assert.equal(sessions.read(initial), undefined);

  for (let count = 0; count < 31; count++)
    assert(sessions.issue(authorization));

  assert.equal(sessions.issue(authorization), undefined);

  now = adminSessionSeconds * 1000;

  assert.equal(sessions.read(rotated), undefined);
  assert(sessions.issue(authorization));
});

test("operator login validates the key, protects writes and revokes the cookie server-side", async (t) => {
  const forward = t.mock.method(
    globalThis,
    "fetch",
    async (_url: RequestInfo | URL, options?: RequestInit) => {
      const received = new Headers(options?.headers).get("authorization");

      return received === authorization
        ? Response.json({ items: [] })
        : Response.json({}, { status: 401 });
    },
  );
  const request = (
    path: string,
    options?: ConstructorParameters<typeof NextRequest>[1],
  ) => new NextRequest(origin + "/api/admin/" + path, options);
  const context = { params: Promise.resolve({ path: ["teams"] }) };

  const invalid = await POST(
    request("session", {
      method: "POST",
      headers: { origin, authorization: `Bearer ${"x".repeat(40)}` },
    }),
  );

  assert.equal(invalid.status, 401);
  assert.equal(invalid.headers.get("set-cookie"), null);

  const signedIn = await POST(
    request("session", {
      method: "POST",
      headers: { origin, authorization },
    }),
  );
  const setCookie = signedIn.headers.get("set-cookie") ?? "";
  const cookie = setCookie.split(";")[0]!;

  assert.equal(signedIn.status, 204);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=strict/i);
  assert.match(setCookie, /Path=\/api\/admin/i);
  assert(!setCookie.includes(authorization.slice(7)));
  assert.deepEqual(
    await GET(request("session", { headers: { cookie } })).json(),
    { connected: true },
  );
  assert.equal(
    (await readTeams(request("teams", { headers: { cookie } }), context))
      .status,
    200,
  );

  const invalidOrigin = { cookie, origin: "https://another.example" };

  assert.equal(
    (
      await writeTeams(
        request("teams", { method: "POST", headers: invalidOrigin }),
        context,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await DELETE(
        request("session", { method: "DELETE", headers: invalidOrigin }),
      )
    ).status,
    403,
  );
  assert.equal(forward.mock.calls.length, 3);

  const signedOut = await DELETE(
    request("session", {
      method: "DELETE",
      headers: { cookie, origin },
    }),
  );

  assert.equal(signedOut.status, 204);
  assert.match(signedOut.headers.get("set-cookie") ?? "", /Max-Age=0/i);
  assert.equal(
    (await readTeams(request("teams", { headers: { cookie } }), context))
      .status,
    401,
  );
  assert.equal(forward.mock.calls.length, 3);
});
