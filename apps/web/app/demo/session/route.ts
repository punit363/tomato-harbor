import { NextRequest, NextResponse } from "next/server";
import {
  guestCookie,
  guestLifetimeSeconds,
  guestSessions,
} from "../../../lib/guest-session";
import { resolveWebOrigin } from "../../../lib/web-origin";

export const POST = (request: NextRequest) => {
  const origin = resolveWebOrigin(request);
  const headers = { "cache-control": "no-store" };

  if (!origin || request.headers.get("origin") !== origin.origin)
    return NextResponse.json(
      { error: { code: "origin_not_allowed" } },
      { status: 403, headers },
    );

  const ending = request.nextUrl.search === "?end=1";
  const response = NextResponse.redirect(
    new URL(ending ? "/" : "/demo", origin),
    {
      status: 303,
      headers,
    },
  );

  response.cookies.set(guestCookie, ending ? "" : guestSessions.issue(), {
    httpOnly: true,
    sameSite: "strict",
    secure: origin.protocol === "https:",
    path: "/demo",
    maxAge: ending ? 0 : guestLifetimeSeconds,
  });

  return response;
};
