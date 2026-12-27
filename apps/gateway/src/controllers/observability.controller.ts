import type { RequestHandler, Response } from "express";
import { z } from "zod";
import type { ObservabilityStore } from "@tomato/database";
import {
  resolveWindow,
  searchSchema,
  spendSchema,
  windowSchema,
} from "../observability/observability.schemas.js";

const fail = (
  reply: Response,
  status: number,
  code: string,
  message: string,
) => {
  reply.status(status).json({
    error: {
      message,
      type: status >= 500 ? "server_error" : "invalid_request_error",
      code,
      param: null,
    },
  });
};

const guarded =
  (
    store: ObservabilityStore | undefined,
    action: RequestHandler,
  ): RequestHandler =>
  async (request, reply, next) => {
    reply.header("cache-control", "no-store");

    if (!store) {
      fail(
        reply,
        503,
        "observability_unavailable",
        "Observability storage is unavailable.",
      );

      return;
    }

    try {
      await action(request, reply, next);
    } catch {
      fail(
        reply,
        503,
        "observability_unavailable",
        "Observability storage is unavailable.",
      );
    }
  };

export const searchTraces = (store?: ObservabilityStore): RequestHandler =>
  guarded(store, async (request, reply) => {
    const parsed = searchSchema.safeParse(request.query);
    const window = parsed.success ? resolveWindow(parsed.data) : null;

    if (!parsed.success || !window) {
      fail(
        reply,
        400,
        "invalid_observability_query",
        "Invalid trace search filters.",
      );

      return;
    }

    const result = await store!.search({
      ...window,
      limit: parsed.data.limit,
      ...(parsed.data.sessionId ? { sessionId: parsed.data.sessionId } : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
      ...(parsed.data.provider ? { provider: parsed.data.provider } : {}),
      ...(parsed.data.cursor ? { before: parsed.data.cursor } : {}),
    });

    reply.json({
      window,
      items: result.items,
      nextCursor: result.next
        ? Buffer.from(JSON.stringify(result.next)).toString("base64url")
        : null,
      coverage: "persisted_terminal_events_only",
    });
  });

export const showTimeline = (store?: ObservabilityStore): RequestHandler =>
  guarded(store, async (request, reply) => {
    const id = z.uuid().safeParse(request.params.requestId);

    if (!id.success || Object.keys(request.query).length) {
      fail(
        reply,
        400,
        "invalid_observability_query",
        "Invalid request identifier or query.",
      );

      return;
    }

    const result = await store!.timeline(id.data.toLowerCase());

    if (!result) {
      fail(
        reply,
        404,
        "trace_not_found",
        "No persisted events were found for this request.",
      );

      return;
    }

    reply.json({
      requestId: id.data.toLowerCase(),
      ...result,
      coverage: "may_be_incomplete",
    });
  });

export const showSummary = (store?: ObservabilityStore): RequestHandler =>
  guarded(store, async (request, reply) => {
    const parsed = windowSchema.safeParse(request.query);
    const window = parsed.success ? resolveWindow(parsed.data) : null;

    if (!window) {
      fail(
        reply,
        400,
        "invalid_observability_query",
        "Invalid analytics window.",
      );

      return;
    }

    const result = await store!.summary(window);

    reply.json({
      window,
      ...result,
      sources: {
        traffic: "persisted_terminal_events_only",
        confirmedSpend: "budget_settlements_created_in_window",
        moneyUnit: "nanorupees",
        cache: "persisted_terminal_events_only",
        cacheSavings:
          "gross_output_only_utf8_bytes_div4_current_pricing_estimate",
        embeddingCost: "unknown_not_subtracted",
        hitRateDenominator: "hits_plus_misses_excludes_bypass_unavailable",
      },
    });
  });

export const showTeamSpend = (store?: ObservabilityStore): RequestHandler =>
  guarded(store, async (request, reply) => {
    const parsed = spendSchema.safeParse(request.query);
    const window = parsed.success ? resolveWindow(parsed.data) : null;

    if (!parsed.success || !window) {
      fail(
        reply,
        400,
        "invalid_observability_query",
        "Invalid spending filters.",
      );

      return;
    }

    const result = await store!.spend({
      ...window,
      limit: parsed.data.limit,
      ...(parsed.data.afterTeamId
        ? { afterTeamId: parsed.data.afterTeamId }
        : {}),
    });

    reply.json({
      window,
      ...result,
      source: "budget_settlements_created_in_window",
      moneyUnit: "nanorupees",
    });
  });
