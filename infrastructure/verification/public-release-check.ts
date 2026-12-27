import {
  publicReleaseOrigin,
  verifyPublicEndpoints,
} from "./release-probes.js";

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

const main = async () => {
  const args = process.argv.slice(2);
  const judgeOff = args[0] === "--hooks-disabled";
  const [candidate, ...extra] = judgeOff ? args.slice(1) : args;

  if (extra.length || candidate?.startsWith("--") || (judgeOff && !candidate))
    throw new Error(
      "Usage: public-release-check.ts [--hooks-disabled] [HTTPS origin]",
    );

  const origin = candidate ? publicReleaseOrigin(candidate) : undefined;

  await verifyRepository();

  if (!origin) {
    console.log(
      JSON.stringify({ deployment: "pending", paidInferenceRequests: 0 }),
    );

    return;
  }

  const result = await verifyPublicEndpoints(
    origin,
    judgeOff ? "disabled" : "enabled",
  );

  console.log(JSON.stringify(result, null, 2));

  if (result.status === "failed") process.exitCode = 1;
};

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Public release verification failed",
  );
  process.exitCode = 1;
}
