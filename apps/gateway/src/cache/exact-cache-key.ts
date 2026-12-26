import { createHash } from "node:crypto";
import type { ChatRequest, LLMProvider } from "../providers/provider.types.js";
import type { RoutingTraceFields } from "../routing/response-attribution.js";

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, child]) => child !== undefined)
        .sort(([left], [right]) => left.localeCompare(right, "en"))
        .map(([key, child]) => [key, canonical(child)]),
    );
  }

  return value;
};

export const exactCacheKey = (input: {
  teamId: string;
  requestedModel: string;
  request: ChatRequest;
  providers: readonly Pick<LLMProvider, "name" | "model">[];
  routing: Pick<
    RoutingTraceFields,
    "routingRevision" | "routingStrategy" | "routingBasis" | "routeHash"
  >;
  topicsRevision: number;
  piiVersion: string;
  topicsVersion: string;
  // Bind implicit output caps and pricing/model-limit snapshots as well as user options.
  execution: unknown;
}) =>
  `cache:exact:v1:${createHash("sha256")
    .update(JSON.stringify(canonical(input)))
    .digest("hex")}`;
