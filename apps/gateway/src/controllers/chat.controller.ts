import {
  prepareOutputValidation,
  schemaFailure,
  type OutputValidator,
} from "../guardrails/schema/validate-output.js";
import { validatedStream } from "../guardrails/schema/validated-stream.js";
import { enforceTopics } from "../guardrails/topics/enforce-topics.js";
import { redactForInference } from "../guardrails/pii/apply-pii.js";
import { watchClientCancellation } from "../utils/client-cancellation.js";
import { createResponseAttribution } from "../routing/response-attribution.js";
import { resolveRouting } from "../routing/resolve-routing.js";
import { RoutingError } from "../routing/routing-error.js";
import { traceContext } from "../tracing/trace.context.js";
import { providerWithTrace } from "../tracing/trace.provider.js";
import type {
  BudgetStore,
  RoutingStore,
  TopicPolicyStore,
} from "@tomato/database";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import type { ModelLimits } from "../budgets/execution/model-limits.js";
import { providerWithBudget } from "../budgets/execution/budget.provider.js";
import type { RequestHandler } from "express";
import type { ChatRequest, LLMProvider } from "../providers/provider.types.js";
import { chatCompletionSchema } from "../validation/chat.schemas.js";
import {
  availableForRequest,
  readChaosProvider,
} from "../services/chaos.service.js";
import { providerWithCircuit } from "../breaker/circuit.provider.js";
import {
  unavailableCircuitStore,
  type CircuitStore,
} from "../breaker/breaker.types.js";
import {
  attemptTimeouts,
  establishmentTimeouts,
  providerWithTimeouts,
} from "../timeouts/timeout.provider.js";
import { providerWithFallback } from "../services/fallback.service.js";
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
        store: routing,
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

    const attribution = createResponseAttribution(
      model,
      selection.providers[0],
      selection.metadata,
    );
    const context = traceContext.getStore();

    if (context) context.routing = attribution.snapshot;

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

    const provider = providerWithFallback(
      availableForRequest(selection.providers, failedProvider).map(
        (candidate) =>
          providerWithCircuit(
            providerWithTrace(
              providerWithBudget(
                providerWithTimeouts(candidate, attemptTimeouts),
                {
                  ...budget,
                  teamId: request.identity!.teamId,
                  requestId: request.requestId,
                },
              ),
            ),
            circuits,
          ),
      ),
      model,
      attribution.observer,
    );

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

    const timedProvider = providerWithTimeouts(provider, establishmentTimeouts);
    const chat: ChatRequest = input;

    try {
      if (stream) {
        await streamChat(
          reply,
          outputValidator
            ? validatedStream(
                timedProvider.stream(chat, cancellation.signal),
                outputValidator,
                cancellation.signal,
              )
            : timedProvider.stream(chat, cancellation.signal),
          cancellation.signal,
          stream_options?.include_usage === true,
          () => attribution.commit(reply),
        );
      } else {
        const result = await timedProvider.complete(chat, cancellation.signal);

        await outputValidator?.completion(result, cancellation.signal);

        if (!cancellation.signal.aborted) {
          attribution.commit(reply);
          reply.json(result);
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
