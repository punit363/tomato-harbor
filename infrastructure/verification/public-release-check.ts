const repository = "https://api.github.com/repos/punit363/tomato-harbor";

const load = async (url: string | URL) => {
  const response = await fetch(url, {
    headers: { "user-agent": "tomato-public-release-verifier" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    await response.body?.cancel();

    throw new Error(`HTTP ${response.status}`);
  }

  return response;
};

const verifyRepository = async () => {
  const result = (await (await load(repository)).json()) as {
    full_name?: string;
    visibility?: string;
    private?: boolean;
    created_at?: string;
    default_branch?: string;
  };

  if (
    result.full_name !== "punit363/tomato-harbor" ||
    result.visibility !== "public" ||
    result.private !== false
  )
    throw new Error("Public repository visibility could not be verified");

  console.log(
    JSON.stringify({
      repository: result.full_name,
      visibility: result.visibility,
      createdAt: result.created_at,
      defaultBranch: result.default_branch,
    }),
  );
};

const isPublicOrigin = (url: URL) =>
  url.protocol === "https:" &&
  !url.username &&
  !url.password &&
  url.pathname === "/" &&
  !url.search &&
  !url.hash &&
  url.hostname.includes(".") &&
  !/\.(?:localhost|local|internal)$/.test(url.hostname) &&
  !/^\d+(?:\.\d+){3}$/.test(url.hostname);

const verifyDeployment = async (candidate: string) => {
  const origin = new URL(candidate);

  if (!isPublicOrigin(origin))
    throw new Error("Use the public HTTPS origin with no path or credentials");

  const pages = ["/", "/refund"];

  for (const page of pages) {
    const response = await load(new URL(page, origin));

    if (!response.headers.get("content-type")?.includes("text/html"))
      throw new Error(`${page} did not return HTML`);

    await response.body?.cancel();
  }

  const health = (await (await load(new URL("/healthz", origin))).json()) as {
    service?: string;
  };
  const discovery = (await (
    await load(new URL("/api/eval/providers", origin))
  ).json()) as { providers?: string[] };

  if (
    health.service !== "gateway" ||
    !Array.isArray(discovery.providers) ||
    !["openai", "gemini"].every((provider) =>
      discovery.providers!.includes(provider),
    )
  )
    throw new Error(
      "The public gateway or real-provider discovery is incomplete",
    );

  console.log(
    JSON.stringify({
      deployment: origin.origin,
      pages,
      gateway: health.service,
      discoveredProviders: discovery.providers,
      paidInferenceRequests: 0,
    }),
  );
};

try {
  await verifyRepository();

  const candidate = process.argv[2];

  if (candidate) await verifyDeployment(candidate);
  else
    console.log("Deployment URL pending. Repository verification completed.");
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Public release verification failed",
  );
  process.exitCode = 1;
}

export {};
