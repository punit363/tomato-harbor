import type { NextRequest } from "next/server";
import { proxyAdmin } from "../../../../lib/admin-proxy";
import { guestCookie, guestSessions } from "../../../../lib/guest-session";
import {
  allowJudgeWrite,
  judgeAuthorization,
} from "../../../../lib/judge-gateway";
import { resolveWebOrigin } from "../../../../lib/web-origin";

const error = (code: string, status: number) =>
  Response.json(
    { error: { code } },
    { status, headers: { "cache-control": "no-store" } },
  );

const handler = async (
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) => {
  const token = request.cookies.get(guestCookie)?.value;

  if (!guestSessions.read(token)) return error("demo_session_required", 401);

  const authorization = judgeAuthorization();

  if (!authorization) return error("demo_unavailable", 503);

  if (request.method !== "GET") {
    const origin = resolveWebOrigin(request);

    if (!origin || origin.origin !== request.headers.get("origin"))
      return error("origin_not_allowed", 403);

    if (!allowJudgeWrite()) return error("demo_write_limit", 429);
  }

  return proxyAdmin(
    request,
    (await context.params).path,
    "http://judge-gateway:4000",
    fetch,
    authorization,
  );
};

export { handler as GET, handler as POST, handler as PUT, handler as DELETE };
