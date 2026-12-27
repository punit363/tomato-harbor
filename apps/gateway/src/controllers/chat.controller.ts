import { assignExperiment } from "../experiments/assignment.js";
import type { ExperimentSettings } from "../experiments/settings.js";
import type { ShadowPublisher } from "../experiments/shadow-queue.js";
import { scheduleShadow } from "../experiments/shadow-sample.js";
import type { CacheSettingsStore } from "@tomato/database";
import type { SemanticCacheDependencies } from "../cache/semantic-cache.types.js";
import { prepareExactCache } from "../cache/exact-cache.session.js";
import type { ExactCacheStore } from "../cache/exact-cache.types.js";
import { createOutputRepair } from "../guardrails/schema/repair-output.js";
import { createChatExecution } from "../services/chat-execution.js";
import {
  prepareOutputValidation,
  schemaFailure,
  type OutputValidator,
} from "../guardrails/schema/validate-output.js";
import { enforceTopics } from "../guardrails/topics/enforce-topics.js";
import { redactForInference } from "../guardrails/pii/apply-pii.js";
import { watchClientCancellation } from "../utils/client-cancellation.js";
import { createResponseAttribution } from "../routing/response-attribution.js";
import { resolveRouting } from "../routing/resolve-routing.js";
import { RoutingError } from "../routing/routing-error.js";
import { traceContext } from "../tracing/trace.context.js";
import type {
  BudgetStore,
  RoutingStore,
  TopicPolicyStore,
} from "@tomato/database";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import type { ModelLimits } from "../budgets/execution/model-limits.js";
import type { RequestHandler } from "express";
import type { ChatRequest, LLMProvider } from "../providers/provider.types.js";
import { chatCompletionSchema } from "../validation/chat.schemas.js";
import {
  availableForRequest,
  readChaosProvider,
} from "../services/chaos.service.js";
import {
  unavailableCircuitStore,
  type CircuitStore,
} from "../breaker/breaker.types.js";
import { chatError } from "../utils/chat-errors.js";
import { streamChat, writeSSE } from "../streaming/chat-stream.js";

export const createChatCompletion =
  (
    providers: readonly LLMProvider[],
    enableEvaluationHooks = false,
    circuits: CircuitStore = unavailableCircuitStore,
    budget: {
      store?: BudgetStore;
      catalog?: PricingCatalog;
      limits?: ModelLimits;
    } = {},
    routing?: RoutingStore,
    topics?: TopicPolicyStore,
    cache?: ExactCacheStore,
    semantic?: SemanticCacheDependencies,
    cacheSettings?: CacheSettingsStore,
    experiments?: ExperimentSettings,
    shadow?: ShadowPublisher,
  ): RequestHandler =>
  async (request, reply) => {
    const parsed = chatCompletionSchema.safeParse(request.body);

    if (!parsed.success) {
      reply.status(400).json({
        error: {
          message: "Invalid chat completion request.",
          type: "invalid_request_error",
          code: "invalid_request",
          param: null,
        },
      });
      return;
    }

    const { model, stream, stream_options, ...rawInput } = parsed.data;
    const cancellation = watchClientCancellation(request, reply);

    if (cancellation.signal.aborted) return;

    let input: ChatRequest;
    let outputValidator: OutputValidator | undefined;

    try {
      await enforceTopics(
        rawInput,
        request.identity!.teamId,
        topics,
        cancellation.signal,
        request.identity!.chatPolicies?.topics,
      );

      if (cancellation.signal.aborted || reply.destroyed) return;

      input = redactForInference(rawInput);
      outputValidator = await prepareOutputValidation(
        input,
        cancellation.signal,
      );
    } catch (error) {
      if (cancellation.signal.aborted || reply.destroyed) return;

      const failure = chatError(error);

      reply.status(failure.status).json(failure.body);

      return;
    }

    let selection: Awaited<ReturnType<typeof resolveRouting>>;

    try {
      selection = await resolveRouting({
        teamId: request.identity!.teamId,
        model,
        request: input,
        providers,
        route: request.get("x-tomato-route"),
        evaluationProvider:
          request.get("x-tomato-eval") === "pinned"
            ? (request.get("x-tomato-eval-provider") ?? "")
            : undefined,
        store: routing,
        snapshot: request.identity!.chatPolicies?.routing,
        catalog: budget.catalog,
        limits: budget.limits,
        signal: cancellation.signal,
      });
    } catch (error) {
      if (cancellation.signal.aborted || reply.destroyed) return;

      const failure =
        error instanceof RoutingError
          ? {
              status: error.status,
              body: {
                error: {
                  message: "Routing policy could not select a provider.",
                  type:
                    error.status === 400
                      ? "invalid_request_error"
                      : "server_error",
                  code: error.code,
                  param: null,
                },
              },
            }
          : chatError(error);

      reply.status(failure.status).json(failure.body);

      return;
    }

    if (cancellation.signal.aborted || reply.destroyed) return;

    const assigned = assignExperiment(
      request,
      model,
      selection.providers,
      experiments?.ab ?? [],
    );
    const candidates = assigned?.providers ?? selection.providers;
    const attribution = createResponseAttribution(
      model,
      candidates[0],
      selection.metadata,
    );
    const context = traceContext.getStore();

    if (context) {
      context.routing = attribution.snapshot;
      context.experiment = assigned?.experiment;
    }

    reply.once("finish", attribution.close);
    reply.once("close", attribution.close);

    const chaosHeader = enableEvaluationHooks
      ? request.get("x-tomato-chaos")
      : undefined;
    const failedProvider = readChaosProvider(chaosHeader, providers);

    if (chaosHeader !== undefined && !failedProvider) {
      reply.status(400).json({
        error: {
          message: "Invalid chaos configuration.",
          type: "invalid_request_error",
          code: "invalid_chaos_header",
          param: null,
        },
      });
      return;
    }

    const cached = await prepareExactCache({
      http: request,
      reply,
      model,
      stream,
      input,
      providers: candidates,
      attribution,
      budget,
      store: cache,
      semantic,
      settingsStore: cacheSettings,
      signal: cancellation.signal,
    });

    if (cancellation.signal.aborted || reply.destroyed) return;

    if (cached.hit) {
      reply.json(cached.hit);
      return;
    }

    const execution = createChatExecution(
      availableForRequest(candidates, failedProvider),
      model,
      attribution.observer,
      circuits,
      {
        ...budget,
        teamId: request.identity!.teamId,
        requestId: request.requestId,
      },
    );
    const provider = execution.provider;
    const output = outputValidator
      ? createOutputRepair({
          request: input,
          validator: outputValidator,
          provider: execution.repair,
          teamId: request.identity!.teamId,
          topics,
          signal: cancellation.signal,
        })
      : undefined;

    if (!provider) {
      reply.status(503).json({
        error: {
          message: failedProvider
            ? "No alternate model provider is available."
            : "No model provider is configured.",
          type: "server_error",
          code: failedProvider
            ? "provider_unavailable"
            : "inference_not_configured",
          param: null,
        },
      });
      return;
    }

    const chat: ChatRequest = input;
    const started = performance.now();

    try {
      if (stream) {
        await streamChat(
          reply,
          output
            ? output.stream(provider.stream(chat, cancellation.signal))
            : provider.stream(chat, cancellation.signal),
          cancellation.signal,
          stream_options?.include_usage === true,
          () => attribution.commit(reply),
        );
      } else {
        const initial = await provider.complete(chat, cancellation.signal);
        const result = output ? await output.complete(initial) : initial;

        if (!cancellation.signal.aborted) {
          attribution.commit(reply);
          await cached.save(result);

          if (!cancellation.signal.aborted && !reply.destroyed) {
            if (shadow && experiments?.shadow)
              scheduleShadow({
                settings: experiments.shadow,
                publisher: shadow,
                request,
                reply,
                chat,
                response: result,
                actualProvider: attribution.snapshot().provider,
                primaryMs: performance.now() - started,
              });

            reply.json(result);
          }
        }
      }
    } catch (error) {
      reply.locals.traceFailed = true;
      schemaFailure(error);

      if (cancellation.signal.aborted || reply.destroyed) {
        return;
      }

      const failure = chatError(error);

      if (reply.headersSent) {
        await writeSSE(reply, failure.body, cancellation.signal).catch(
          () => undefined,
        );
        reply.end();
        return;
      }

      if (failure.retryAfter) {
        reply.header("retry-after", failure.retryAfter);
      }

      reply.status(failure.status).json(failure.body);
    } finally {
      cancellation.dispose();
    }
  };
