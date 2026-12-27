import { planBudgetAttempt } from "../../apps/gateway/src/budgets/execution/model-limits.js";
import { prepareComparison } from "../../apps/gateway/src/evaluations/comparison/plan.js";
import { readConfig } from "../../apps/gateway/src/config.js";

type Provider = "openai" | "gemini";

const access = async (provider: Provider, key?: string, model?: string) => {
  if (!key) return { status: "key_missing" };

  const base =
    provider === "openai"
      ? "https://api.openai.com/v1/models"
      : "https://generativelanguage.googleapis.com/v1beta/models";
  const id = provider === "gemini" ? model?.replace(/^models\//, "") : model;
  const endpoint = id
    ? `${base}/${encodeURIComponent(id)}`
    : provider === "gemini"
      ? `${base}?pageSize=1`
      : `${base}?limit=1`;
  const headers: Record<string, string> =
    provider === "openai"
      ? { authorization: `Bearer ${key}` }
      : { "x-goog-api-key": key };

  try {
    const response = await fetch(endpoint, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });

    if (response.ok && id) {
      const value = (await response.json()) as { id?: string; name?: string };
      const matched =
        provider === "openai" ? value.id === id : value.name === `models/${id}`;

      return {
        status: matched
          ? "model_metadata_accessible"
          : "unexpected_model_metadata",
        http: response.status,
      };
    }

    await response.body?.cancel();

    return {
      status: response.ok ? "catalog_accessible" : "metadata_rejected",
      http: response.status,
    };
  } catch {
    return { status: "metadata_unreachable" };
  }
};

const preflight = (
  provider: Provider,
  model: string | undefined,
  config: ReturnType<typeof readConfig>,
) => {
  if (!model) return "model_missing";

  try {
    planBudgetAttempt(
      { name: provider, model },
      {
        messages: [{ role: "user", content: "fixture" }],
        max_completion_tokens: 1,
      },
      config.PRICING_CONFIG_JSON,
      config.BUDGET_MODEL_LIMITS_JSON,
    );

    return "pricing_and_limits_present";
  } catch {
    return "pricing_or_limits_unavailable";
  }
};

try {
  const config = readConfig(process.env);
  const args = process.argv.slice(2);

  if (args.length && (args.length !== 2 || args[0] !== "--plan"))
    throw new Error(
      "Usage: provider-access.ts [--plan comparison-config.json]",
    );

  const plan = args.length
    ? await prepareComparison(await Bun.file(args[1]!).json())
    : undefined;
  const models = {
    openai:
      plan?.config.targets.find((target) => target.provider === "openai")
        ?.model ?? config.OPENAI_MODEL,
    gemini:
      plan?.config.targets.find((target) => target.provider === "gemini")
        ?.model ?? config.GEMINI_MODEL,
  };
  const [openai, gemini] = await Promise.all([
    access("openai", config.OPENAI_API_KEY, models.openai),
    access("gemini", config.GEMINI_API_KEY, models.gemini),
  ]);
  const runtimePricing = {
    openai: preflight("openai", config.OPENAI_MODEL, config),
    gemini: preflight("gemini", config.GEMINI_MODEL, config),
  };
  const readable = [openai, gemini].every(
    (result) => result.status === "model_metadata_accessible",
  );
  const matches =
    !plan ||
    (models.openai === config.OPENAI_MODEL &&
      models.gemini === config.GEMINI_MODEL &&
      plan.catalog.version === config.PRICING_CONFIG_JSON?.version &&
      plan.config.modelLimits.every((expected) =>
        config.BUDGET_MODEL_LIMITS_JSON?.some(
          (actual) => JSON.stringify(actual) === JSON.stringify(expected),
        ),
      ));
  const liveConfigurationReady =
    readable &&
    matches &&
    Object.values(runtimePricing).every(
      (status) => status === "pricing_and_limits_present",
    );

  console.log(
    JSON.stringify(
      {
        openai: {
          model: models.openai,
          metadata: openai,
          billing: runtimePricing.openai,
        },
        gemini: {
          model: models.gemini,
          metadata: gemini,
          billing: runtimePricing.gemini,
        },
        ...(plan
          ? {
              comparisonPlan: {
                digest: plan.public.configDigest,
                primaryRequests: plan.public.primaryRequests,
                teamBudgetInr: plan.public.budgetInr,
                capMayStopRun: plan.public.capMayStopRun,
                metadataReadable: readable,
              },
            }
          : {}),
        liveConfigurationReady,
        inferenceRequests: 0,
      },
      null,
      2,
    ),
  );

  if (plan ? !readable : !liveConfigurationReady) process.exitCode = 1;
} catch {
  console.error(
    "Provider configuration or comparison plan could not be verified.",
  );
  process.exitCode = 1;
}
