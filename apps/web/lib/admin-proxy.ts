import { readBoundedBody } from "./request-body";

// Fixed destination and narrow route/method allowlist: never proxy caller-supplied URLs.
const uuid = "[a-fA-F0-9-]{36}";
const traceUuid = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
const promptCollection = `teams/${uuid}/prompts`;
const namedPrompt = `${promptCollection}/[a-z][a-z0-9_-]{0,63}`;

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
  { path: /^experiments$/, methods: ["GET"], queries: ["teamId"] },
  {
    path: /^experiments\/(ab|shadow)$/,
    methods: ["GET"],
    queries: ["teamId", "experimentId", "from", "to"],
  },
  {
    path: /^operator\/(team-spend|expensive-requests|cache)$/,
    methods: ["GET"],
    queries: ["teamId", "from", "to"],
  },
  { path: /^operator\/providers$/, methods: ["GET"], queries: [] },
  { path: /^operator\/budgets$/, methods: ["GET"], queries: ["teamId"] },
  { path: /^pricing$/, methods: ["GET"], queries: [] },
  { path: /^pricing\/quote$/, methods: ["POST"], queries: [] },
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
  {
    path: new RegExp(`^${promptCollection}$`),
    methods: ["GET", "POST"],
    queries: ["after"],
  },
  {
    path: new RegExp(`^${namedPrompt}$`),
    methods: ["GET"],
    queries: [],
  },
  {
    path: new RegExp(`^${namedPrompt}/versions$`),
    methods: ["GET", "POST"],
    queries: ["after"],
  },
  {
    path: new RegExp(`^${namedPrompt}/versions/[1-9][0-9]{0,9}$`),
    methods: ["GET"],
    queries: [],
  },
  {
    path: new RegExp(`^${namedPrompt}/production$`),
    methods: ["GET", "PUT"],
    queries: [],
  },
  {
    path: new RegExp(`^${namedPrompt}/promotions$`),
    methods: ["GET"],
    queries: ["after"],
  },
  { path: /^traces$/, methods: ["GET"], queries: traceSearchQueries },
  { path: new RegExp(`^traces/${traceUuid}$`), methods: ["GET"], queries: [] },
  { path: /^observability\/producer$/, methods: ["GET"], queries: [] },
  {
    path: /^observability\/summary$/,
    methods: ["GET"],
    queries: ["teamId", "from", "to"],
  },
  {
    path: /^observability\/spend$/,
    methods: ["GET"],
    queries: ["teamId", "from", "to", "afterTeamId", "limit"],
  },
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
  authorization = request.headers.get("authorization"),
) => {
  const route = path.join("/");
  const headers = { "cache-control": "no-store" };

  const approved = routes.find(
    (entry) => entry.path.test(route) && entry.methods.includes(request.method),
  );

  if (!approved)
    return Response.json(
      { error: { code: "unsupported_admin_route" } },
      { status: 404, headers },
    );

  const token = authorization;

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
    const queryNames = approved.queries
      ? request.method === "GET"
        ? approved.queries
        : []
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
