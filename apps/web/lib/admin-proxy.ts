// Fixed destination and narrow route/method allowlist: never proxy caller-supplied URLs.
const uuid = "[a-fA-F0-9-]{36}";
const routes = [
  { path: /^teams$/, methods: ["GET", "POST"] },
  { path: new RegExp(`^teams/${uuid}/keys$`), methods: ["GET", "POST"] },
  { path: new RegExp(`^teams/${uuid}/keys/${uuid}$`), methods: ["DELETE"] },
  {
    path: new RegExp(`^teams/${uuid}/keys/${uuid}/rotate$`),
    methods: ["POST"],
  },
  {
    path: new RegExp(
      `^teams/${uuid}/(budget|cache|routing|guardrails/topics)$`,
    ),
    methods: ["GET", "PUT"],
  },
  { path: /^observability\/summary$/, methods: ["GET"] },
];

export const proxyAdmin = async (
  request: Request,
  path: string[],
  upstream: string,
  transport: typeof fetch = fetch,
) => {
  const route = path.join("/");
  const headers = { "cache-control": "no-store" };

  if (
    !routes.some(
      (entry) =>
        entry.path.test(route) && entry.methods.includes(request.method),
    )
  )
    return Response.json(
      { error: { code: "unsupported_admin_route" } },
      { status: 404, headers },
    );

  const token = request.headers.get("authorization");

  if (!token || !/^Bearer [^\s,]{32,4096}$/.test(token))
    return Response.json(
      { error: { code: "admin_key_required" } },
      { status: 401, headers },
    );

  try {
    const base = new URL(upstream);

    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash
    )
      throw new Error();

    const url = new URL(`/api/admin/${route}`, base);
    const incoming = new URL(request.url);

    for (const [name, value] of incoming.searchParams) {
      if (
        !["after", "teamId", "from", "to"].includes(name) ||
        value.length > 100
      )
        return Response.json(
          { error: { code: "invalid_admin_query" } },
          { status: 400, headers },
        );

      url.searchParams.set(name, value);
    }

    const body = ["POST", "PUT"].includes(request.method)
      ? await request.text()
      : undefined;

    if (body && body.length > 65536)
      return Response.json(
        { error: { code: "request_too_large" } },
        { status: 413, headers },
      );

    const response = await transport(url, {
      method: request.method,
      headers: { authorization: token, "content-type": "application/json" },
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });

    return new Response(
      response.status === 204 ? null : await response.text(),
      {
        status: response.status,
        headers: { ...headers, "content-type": "application/json" },
      },
    );
  } catch {
    return Response.json(
      { error: { code: "gateway_unavailable" } },
      { status: 503, headers },
    );
  }
};
