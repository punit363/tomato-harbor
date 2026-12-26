import { proxyAdmin } from "../../../../lib/admin-proxy";

const handler = async (
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) =>
  proxyAdmin(
    request,
    (await context.params).path,
    process.env.GATEWAY_ADMIN_ORIGIN ?? "http://127.0.0.1:4000",
  );

export { handler as GET, handler as POST, handler as PUT, handler as DELETE };
