import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { GET as readTeams } from "../app/api/admin/[...path]/route";
import { POST } from "../app/demo/session/route";
import {
  createGuestSessions,
  guestCookie,
  guestLifetimeSeconds,
  guestSessions,
} from "../lib/guest-session";

test("guest pass expires at its original deadline and rejects tampering", () => {
  let now = 1000;
  const sessions = createGuestSessions(Buffer.alloc(32, 1), () => now);
  const token = sessions.issue();
  const deadline = now + guestLifetimeSeconds * 1000;
  const signature = token.split(".")[1];

  assert.equal(sessions.read(token)?.expiresAt, deadline);
  assert.equal(sessions.read(`${deadline / 1000 + 1}.${signature}`), undefined);
  assert.equal(
    createGuestSessions(Buffer.alloc(32, 2), () => now).read(token),
    undefined,
  );

  now = deadline;

  assert.equal(sessions.read(token), undefined);
});

test("demo entry issues a scoped cookie and the admin route rejects it", async (t) => {
  const previous = process.env.TOMATO_PUBLIC_ORIGIN;
  const origin = "https://demo.example";

  process.env.TOMATO_PUBLIC_ORIGIN = origin;
  t.after(() => {
    if (previous === undefined) delete process.env.TOMATO_PUBLIC_ORIGIN;
    else process.env.TOMATO_PUBLIC_ORIGIN = previous;
  });

  const start = (incomingOrigin: string, end = false) =>
    POST(
      new NextRequest(origin + "/demo/session" + (end ? "?end=1" : ""), {
        method: "POST",
        headers: { origin: incomingOrigin },
      }),
    );

  assert.equal(start("https://other.example").status, 403);

  const response = start(origin);
  const cookie = response.cookies.get(guestCookie);

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), origin + "/demo");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(cookie?.httpOnly, true);
  assert.equal(cookie?.secure, true);
  assert.equal(cookie?.sameSite, "strict");
  assert.equal(cookie?.path, "/demo");
  assert.equal(cookie?.maxAge, guestLifetimeSeconds);
  assert(guestSessions.read(cookie?.value));

  const rejected = await readTeams(
    new NextRequest(origin + "/api/admin/teams", {
      headers: { cookie: `${guestCookie}=${cookie?.value}` },
    }),
    { params: Promise.resolve({ path: ["teams"] }) },
  );

  assert.equal(rejected.status, 401);

  const ending = start(origin, true);

  assert.equal(ending.headers.get("location"), origin + "/");
  assert.equal(ending.cookies.get(guestCookie)?.maxAge, 0);
});
