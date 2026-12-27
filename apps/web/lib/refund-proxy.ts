import { readBoundedBody } from "./request-body";

const operations = new Map([
  ["session", ["GET", "POST", "DELETE"]],
  ["orders", ["GET"]],
  ["messages", ["POST"]],
  ["confirm", ["POST"]],
]);
const noStore = { "cache-control": "no-store" };

const browserHeaders = (request: Request) => {
  const headers = new Headers();
  const origin = request.headers.get("origin");
  const cookies = request.headers
    .get("cookie")
    ?.split(";")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("tomato_refund="));

  if (origin) headers.set("origin", origin);

  if (
    cookies?.length === 1 &&
    /^tomato_refund=[A-Za-z0-9_-]{43}$/.test(cookies[0]!)
  ) {
    headers.set("cookie", cookies[0]!);
  }

  if (request.method === "POST")
    headers.set("content-type", "application/json");

  return headers;
};

export const proxyRefund = async (
  request: Request,
  path: string[],
  upstream: string,
  transport: typeof fetch = fetch,
) => {
  const operation = path.length === 1 ? path[0]! : "";

  if (
    !operations.get(operation)?.includes(request.method) ||
    new URL(request.url).search
  ) {
    return Response.json(
      { error: "refund_route_not_found" },
      { status: 404, headers: noStore },
    );
  }

  if (
    request.method === "POST" &&
    !/^application\/json(?:;|$)/i.test(
      request.headers.get("content-type") ?? "",
    )
  ) {
    return Response.json(
      { error: "invalid_body" },
      { status: 415, headers: noStore },
    );
  }

  try {
    const base = new URL(upstream);

    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash
    ) {
      throw new Error("Invalid refund service origin");
    }

    const body =
      request.method === "POST"
        ? await readBoundedBody(request, 8192)
        : undefined;
    const response = await transport(
      new URL("/api/refund/" + operation, base),
      {
        method: request.method,
        body,
        headers: browserHeaders(request),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(285000)]),
      },
    );
    const headers = new Headers({
      ...noStore,
      "content-type": "application/json",
    });
    const cookie =
      operation === "session" && request.method !== "GET"
        ? response.headers.get("set-cookie")
        : null;

    if (cookie?.startsWith("tomato_refund=")) headers.set("set-cookie", cookie);

    return new Response(response.status === 204 ? null : response.body, {
      status: response.status,
      headers,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "body_limit") {
      return Response.json(
        { error: "body_too_large" },
        { status: 413, headers: noStore },
      );
    }

    return Response.json(
      { error: "refund_service_unavailable" },
      { status: 503, headers: noStore },
    );
  }
};
