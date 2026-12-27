import type { NextRequest } from "next/server";
import { proxyAdmin } from "../../../../lib/admin-proxy";
import {
  adminSessionCookie,
  adminSessionHeaders,
  adminSessions,
} from "../../../../lib/admin-session";
import { resolveWebOrigin } from "../../../../lib/web-origin";

const handler = async (
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) => {
  let authorization = request.headers.get("authorization");
  const token = request.cookies.get(adminSessionCookie)?.value;

  if (!authorization) {
    authorization = adminSessions.read(token) ?? null;

    if (authorization && request.method !== "GET") {
      const origin = resolveWebOrigin(request);

      if (!origin || request.headers.get("origin") !== origin.origin)
        return Response.json(
          { error: { code: "origin_not_allowed" } },
          { status: 403, headers: adminSessionHeaders },
        );
    }
  }

  const response = await proxyAdmin(
    request,
    (await context.params).path,
    process.env.GATEWAY_ADMIN_ORIGIN ?? "http://127.0.0.1:4000",
    fetch,
    authorization,
  );

  if (response.status === 401 && !request.headers.has("authorization"))
    adminSessions.revoke(token);

  return response;
};

export { handler as GET, handler as POST, handler as PUT, handler as DELETE };
