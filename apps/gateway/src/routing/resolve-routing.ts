import { createHash } from "node:crypto";
import { routeNameSchema, routingConfigurationSchema } from "@tomato/contracts";
import type { RoutingStore } from "@tomato/database";
import type { ChatRequest, LLMProvider } from "../providers/provider.types.js";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import type { ModelLimits } from "../budgets/execution/model-limits.js";
import { selectProvider } from "../services/chat.service.js";
import { rankProviders } from "./rank-providers.js";
import { RoutingError } from "./routing-error.js";

export const resolveRouting = async (input: {
  teamId: string;
  route?: string;
  evaluationProvider?: string;
  model: string;
  request: ChatRequest;
  providers: readonly LLMProvider[];
  store?: RoutingStore;
  snapshot?: { revision: number; config: unknown } | null;
  catalog?: PricingCatalog;
  limits?: ModelLimits;
  signal?: AbortSignal;
}) => {
  if (
    input.route !== undefined &&
    !routeNameSchema.safeParse(input.route).success
  ) {
    throw new RoutingError("invalid_routing_route", 400);
  }

  if (!input.store) throw new RoutingError("routing_unavailable", 503);

  const saved =
    input.snapshot === undefined
      ? await input.store.get(input.teamId).catch(() => {
          throw new RoutingError("routing_unavailable", 503);
        })
      : (input.snapshot ?? { revision: 0, config: null });

  input.signal?.throwIfAborted();

  if (!saved || !Number.isInteger(saved.revision) || saved.revision < 0)
    throw new RoutingError("routing_unavailable", 503);

  const parsed =
    saved.config === null
      ? null
      : routingConfigurationSchema.safeParse(saved.config);

  if (parsed && !parsed.success)
    throw new RoutingError("routing_unavailable", 503);

  const config = parsed?.success ? parsed.data : null;
  const override = input.route
    ? config?.routes.find((route) => route.name === input.route)
    : undefined;

  if (input.route && !override)
    throw new RoutingError("routing_route_not_found", 400);

  const policy = override?.policy ?? config?.defaultPolicy;
  const preferred = selectProvider(input.providers, input.model);
  const ranked = policy
    ? await rankProviders(
        policy,
        input.providers,
        input.request,
        input.model,
        input.store,
        input.catalog,
        input.limits,
      )
    : {
        providers: preferred
          ? [
              preferred,
              ...input.providers.filter((provider) => provider !== preferred),
            ]
          : [],
        basis: input.providers.some(
          (provider) => provider.model === input.model,
        )
          ? ("explicit_model" as const)
          : ("configured_priority" as const),
      };

  if (input.evaluationProvider !== undefined) {
    const pinned = ranked.providers.filter(
      (provider) =>
        provider.name === input.evaluationProvider &&
        provider.model === input.model,
    );

    if (pinned.length !== 1)
      throw new RoutingError("evaluation_model_unavailable", 400);

    ranked.providers = pinned;
  }

  return {
    ...ranked,
    metadata: {
      routingStrategy: policy?.strategy ?? "priority",
      routingRevision: saved.revision,
      routingBasis: ranked.basis,
      routeHash: createHash("sha256")
        .update(input.route ?? "default")
        .digest("hex"),
    },
  };
};
