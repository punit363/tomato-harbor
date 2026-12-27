const readBoundedBody = async (request: Request) => {
  const reader = request.body?.getReader();

  if (!reader) return undefined;

  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        void reader.cancel().catch(() => undefined);
        reject(new Error("body_timeout"));
      }, 5000);
    });

    for (;;) {
      const next = await Promise.race([reader.read(), timeout]);

      if (next.done) break;

      size += next.value.byteLength;

      if (size > 65536) {
        void reader.cancel().catch(() => undefined);
        throw new Error("body_limit");
      }

      chunks.push(next.value);
    }

    const bytes = new Uint8Array(size);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
};

// Fixed destination and narrow route/method allowlist: never proxy caller-supplied URLs.
const uuid = "[a-fA-F0-9-]{36}";
const traceUuid = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
const commonQueries = ["after", "afterTeamId", "teamId", "from", "to"];
const traceSearchQueries = [
  "teamId",
  "sessionId",
  "from",
  "to",
  "status",
  "provider",
  "cursor",
  "limit",
];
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
  { path: /^traces$/, methods: ["GET"] },
  { path: new RegExp(`^traces/${traceUuid}$`), methods: ["GET"] },
  { path: /^observability\/(summary|spend)$/, methods: ["GET"] },
  {
    path: new RegExp(`^teams/${uuid}/evaluations(?:/${uuid}/report)?$`),
    methods: ["GET"],
  },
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
    const queryNames =
      route === "traces"
        ? traceSearchQueries
        : route.startsWith("traces/")
          ? []
          : commonQueries;

    for (const [name, value] of incoming.searchParams) {
      if (
        !queryNames.includes(name) ||
        url.searchParams.has(name) ||
        value.length > (route === "traces" && name === "cursor" ? 512 : 100)
      )
        return Response.json(
          { error: { code: "invalid_admin_query" } },
          { status: 400, headers },
        );

      url.searchParams.set(name, value);
    }

    const body = ["POST", "PUT"].includes(request.method)
      ? await readBoundedBody(request)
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
  } catch (error) {
    if (error instanceof Error && error.message === "body_limit")
      return Response.json(
        { error: { code: "request_too_large" } },
        { status: 413, headers },
      );

    return Response.json(
      { error: { code: "gateway_unavailable" } },
      { status: 503, headers },
    );
  }
};
