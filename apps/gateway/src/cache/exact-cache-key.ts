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

export interface CacheKeyInput {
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
}

export const cacheFingerprint = (input: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(canonical(input)))
    .digest("hex");

export const exactCacheKey = (input: CacheKeyInput) =>
  `cache:exact:v1:${cacheFingerprint(input)}`;
