import { planBudgetAttempt } from "../../apps/gateway/src/budgets/execution/model-limits.js";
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

    await response.body?.cancel();

    return {
      status: response.ok
        ? id
          ? "model_metadata_accessible"
          : "catalog_accessible"
        : "metadata_rejected",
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

  const openai = await access(
    "openai",
    config.OPENAI_API_KEY,
    config.OPENAI_MODEL,
  );
  const gemini = await access(
    "gemini",
    config.GEMINI_API_KEY,
    config.GEMINI_MODEL,
  );

  console.log(
    JSON.stringify(
      {
        openai: {
          metadata: openai,
          billing: preflight("openai", config.OPENAI_MODEL, config),
        },
        gemini: {
          metadata: gemini,
          billing: preflight("gemini", config.GEMINI_MODEL, config),
        },
        inferenceRequests: 0,
      },
      null,
      2,
    ),
  );

  const ready =
    [openai, gemini].every(
      (result) => result.status === "model_metadata_accessible",
    ) &&
    preflight("openai", config.OPENAI_MODEL, config) ===
      "pricing_and_limits_present" &&
    preflight("gemini", config.GEMINI_MODEL, config) ===
      "pricing_and_limits_present";

  if (!ready) process.exitCode = 1;
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Provider configuration check failed",
  );
  process.exitCode = 1;
}
