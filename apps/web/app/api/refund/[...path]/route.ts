import { proxyRefund } from "../../../../lib/refund-proxy";

const handler = async (
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) =>
  proxyRefund(
    request,
    (await context.params).path,
    process.env.REFUND_AGENT_ORIGIN ?? "http://127.0.0.1:4002",
  );

export { handler as GET, handler as POST, handler as DELETE };
