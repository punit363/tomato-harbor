type FetchProbe = (url: URL, init: RequestInit) => Promise<Response>;
export type HookState = "enabled" | "disabled";
type ProbePath =
  "/" | "/refund" | "/healthz" | "/api/eval/providers" | "/v1/auth/me";
type Failure =
  | "unreachable"
  | "unexpected_status"
  | "unexpected_content"
  | "provider_configuration_incomplete";

export interface ProbeResult {
  path: ProbePath;
  status: "passed" | "failed";
  expectedStatus: number;
  httpStatus: number | null;
  durationMs: number;
  reason?: Failure;
}

const expectedProviders = ["openai", "gemini"];
const requestTimeout = 8_000;

export const publicReleaseOrigin = (value: string) => {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error("Use a public HTTPS origin without a path or credentials");
  }

  const hostname = url.hostname.replace(/\.$/, "");

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !hostname.includes(".") ||
    /\.(localhost|local|internal)$/.test(hostname) ||
    /^\d+(\.\d+){3}$/.test(hostname)
  )
    throw new Error("Use a public HTTPS origin without a path or credentials");

  return url;
};

const textPrefix = async (
  response: Response,
  byteLimit: number,
  found?: (value: string) => boolean,
) => {
  const reader = response.body?.getReader();

  if (!reader) throw new Error("Response has no readable body");

  const decoder = new TextDecoder();
  let text = "";
  let remaining = byteLimit;

  try {
    for (;;) {
      const next = await reader.read();

      if (next.done) return text + decoder.decode();

      const bytes = next.value.subarray(0, remaining);

      remaining -= bytes.byteLength;
      text += decoder.decode(bytes, { stream: true });

      if (found?.(text)) return text;

      if (next.value.byteLength > bytes.byteLength || remaining === 0)
        throw new Error("Probe response exceeded its read limit");
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
};

const json = async (response: Response) => {
  if (!response.headers.get("content-type")?.startsWith("application/json"))
    throw new Error("Probe expected JSON");

  return JSON.parse(await textPrefix(response, 8_192)) as unknown;
};

const fields = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

interface Check {
  path: ProbePath;
  expectedStatus: number;
  verify: (response: Response) => Promise<Failure | undefined>;
}

const page = (path: "/" | "/refund", title: string): Check => ({
  path,
  expectedStatus: 200,
  verify: async (response) => {
    if (!response.headers.get("content-type")?.startsWith("text/html"))
      return "unexpected_content";

    const titleTag = `<title>${title}</title>`;

    if (
      !(
        await textPrefix(response, 65_536, (prefix) =>
          prefix.includes(titleTag),
        )
      ).includes(titleTag)
    )
      return "unexpected_content";
  },
});

const checks = (hooks: HookState): Check[] => [
  page("/", "Tomato · AI Platform"),
  page("/refund", "Refund support · Tomato"),
  {
    path: "/healthz",
    expectedStatus: 200,
    verify: async (response) => {
      const health = fields(await json(response));

      if (health.service !== "gateway" || health.status !== "ok")
        return "unexpected_content";
    },
  },
  {
    path: "/api/eval/providers",
    expectedStatus: hooks === "enabled" ? 200 : 404,
    verify: async (response) => {
      const discovery = fields(await json(response));

      if (hooks === "disabled")
        return fields(discovery.error).code === "not_found"
          ? undefined
          : "unexpected_content";

      if (
        !Array.isArray(discovery.providers) ||
        !response.headers.get("cache-control")?.includes("no-store")
      )
        return "unexpected_content";

      const list = discovery.providers;

      if (!expectedProviders.every((provider) => list.includes(provider)))
        return "provider_configuration_incomplete";
    },
  },
  {
    path: "/v1/auth/me",
    expectedStatus: 401,
    verify: async (response) => {
      const identity = fields(await json(response));

      if (
        fields(identity.error).code !== "invalid_api_key" ||
        !response.headers.get("www-authenticate")?.startsWith("Bearer")
      )
        return "unexpected_content";
    },
  },
];

const verifyProbe = async (
  origin: URL,
  check: Check,
  transport: FetchProbe,
): Promise<ProbeResult> => {
  const started = performance.now();
  let response: Response;

  const result = (
    httpStatus: number | null,
    reason?: Failure,
  ): ProbeResult => ({
    path: check.path,
    status: reason ? "failed" : "passed",
    expectedStatus: check.expectedStatus,
    httpStatus,
    durationMs: Math.round(performance.now() - started),
    ...(reason ? { reason } : {}),
  });

  try {
    response = await transport(new URL(check.path, origin), {
      method: "GET",
      headers: {
        "user-agent": "tomato-public-release-verifier",
        "cache-control": "no-cache",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(requestTimeout),
    });
  } catch {
    return result(null, "unreachable");
  }

  try {
    if (response.status !== check.expectedStatus)
      return result(response.status, "unexpected_status");

    return result(response.status, await check.verify(response));
  } catch {
    return result(response.status, "unexpected_content");
  } finally {
    if (!response.bodyUsed) void response.body?.cancel().catch(() => undefined);
  }
};

export const verifyPublicEndpoints = async (
  origin: URL,
  hooks: HookState = "enabled",
  transport: FetchProbe = fetch,
) => {
  const probes = await Promise.all(
    checks(hooks).map((check) => verifyProbe(origin, check, transport)),
  );

  return {
    checkedAt: new Date().toISOString(),
    origin: origin.origin,
    hooks,
    status: probes.every((probe) => probe.status === "passed")
      ? ("passed" as const)
      : ("failed" as const),
    probes,
    paidInferenceRequests: 0 as const,
  };
};
