import { createHash } from "node:crypto";
import type { Response } from "express";
import type { TraceEvent } from "@tomato/contracts";
import type {
  LLMProvider,
  RoutingObserver,
} from "../providers/provider.types.js";

type ProviderIdentity = Pick<LLMProvider, "name" | "model">;

export type RoutingTraceFields = Pick<
  TraceEvent,
  | "requestedModelHash"
  | "preferredProvider"
  | "preferredModelHash"
  | "provider"
  | "modelHash"
  | "responseModelHash"
  | "fallback"
  | "fallbackAttempted"
  | "routeAttempts"
  | "routingStrategy"
  | "routingRevision"
  | "routingBasis"
  | "routeHash"
>;

const hashModel = (model: string) =>
  createHash("sha256").update(model).digest("hex");

export const createResponseAttribution = (
  requestedModel: string,
  preferred?: ProviderIdentity,
  policy?: Pick<
    RoutingTraceFields,
    "routingStrategy" | "routingRevision" | "routingBasis" | "routeHash"
  >,
) => {
  const intent = {
    requestedModelHash: hashModel(requestedModel),
    ...policy,
    ...(preferred
      ? {
          preferredProvider: preferred.name,
          preferredModelHash: hashModel(preferred.model),
        }
      : {}),
  };

  let routeAttempts = 0;
  let fallbackAttempted = false;
  let selected: (ProviderIdentity & { responseModelHash?: string }) | undefined;
  let serving: typeof selected;
  let closed = false;

  const observer: RoutingObserver = {
    attempt: (provider) => {
      if (closed) return;

      routeAttempts += 1;
      fallbackAttempted ||=
        preferred !== undefined && provider.name !== preferred.name;
    },

    response: (provider, responseModel) => {
      if (closed) return;

      // Copy the real candidate identity; never read the fallback wrapper's name.
      selected = {
        name: provider.name,
        model: provider.model,
        ...(typeof responseModel === "string"
          ? { responseModelHash: hashModel(responseModel) }
          : {}),
      };
    },
  };

  const snapshot = (): RoutingTraceFields => ({
    ...intent,
    routeAttempts,
    fallbackAttempted,
    ...(serving
      ? {
          provider: serving.name,
          modelHash: hashModel(serving.model),
          responseModelHash: serving.responseModelHash,
          fallback: preferred !== undefined && serving.name !== preferred.name,
        }
      : {}),
  });

  const commit = (reply: Response) => {
    if (closed || !selected || reply.headersSent) return;

    serving = selected;

    reply.set({
      "x-tomato-provider": serving.name,
      ...(policy
        ? {
            "x-tomato-routing-strategy": policy.routingStrategy!,
            "x-tomato-routing-revision": String(policy.routingRevision),
            "x-tomato-routing-basis": policy.routingBasis!,
          }
        : {}),
      "x-tomato-model-hash": hashModel(serving.model),
      ...(serving.responseModelHash
        ? { "x-tomato-response-model-hash": serving.responseModelHash }
        : {}),
      "x-tomato-fallback": String(
        preferred !== undefined && serving.name !== preferred.name,
      ),
      "x-tomato-route-attempts": String(routeAttempts),
    });
  };

  const close = () => {
    closed = true;
  };

  return { observer, snapshot, commit, close };
};
