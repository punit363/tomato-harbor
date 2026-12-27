import { NextRequest, NextResponse } from "next/server";
import { proxyAdmin } from "../../../../lib/admin-proxy";
import {
  adminSessionCookie,
  adminSessionHeaders,
  adminSessionSeconds,
  adminSessions,
} from "../../../../lib/admin-session";
import { resolveWebOrigin } from "../../../../lib/web-origin";

const reply = (status: number, code: string) =>
  NextResponse.json(
    { error: { code } },
    { status, headers: adminSessionHeaders },
  );

const sessionResponse = (token: string, maxAge: number, secure: boolean) => {
  const response = new NextResponse(null, {
    status: 204,
    headers: adminSessionHeaders,
  });

  response.cookies.set(adminSessionCookie, token, {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/api/admin",
    maxAge,
  });

  return response;
};

const sessionToken = (request: NextRequest) =>
  request.cookies.get(adminSessionCookie)?.value;

export const GET = (request: NextRequest) =>
  NextResponse.json(
    { connected: Boolean(adminSessions.read(sessionToken(request))) },
    { headers: adminSessionHeaders },
  );

export const POST = async (request: NextRequest) => {
  const origin = resolveWebOrigin(request);

  if (!origin || request.headers.get("origin") !== origin.origin)
    return reply(403, "origin_not_allowed");

  const authorization = request.headers.get("authorization");

  if (!authorization || !/^Bearer [^\s,]{32,4096}$/.test(authorization))
    return reply(401, "invalid_api_key");

  const validation = await proxyAdmin(
    new Request(new URL("/api/admin/teams", origin), {
      headers: { authorization },
    }),
    ["teams"],
    process.env.GATEWAY_ADMIN_ORIGIN ?? "http://127.0.0.1:4000",
  );

  await validation.body?.cancel();

  if (!validation.ok)
    return validation.status === 401
      ? reply(401, "invalid_api_key")
      : reply(503, "gateway_unavailable");

  const token = adminSessions.issue(authorization, sessionToken(request));

  if (!token) return reply(503, "session_capacity");

  return sessionResponse(
    token,
    adminSessionSeconds,
    origin.protocol === "https:",
  );
};

export const DELETE = (request: NextRequest) => {
  const origin = resolveWebOrigin(request);

  if (!origin || request.headers.get("origin") !== origin.origin)
    return reply(403, "origin_not_allowed");

  adminSessions.revoke(sessionToken(request));

  return sessionResponse("", 0, origin.protocol === "https:");
};
