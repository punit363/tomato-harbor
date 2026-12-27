import type { RequestHandler } from "express";
import { traceSessionIdSchema } from "@tomato/contracts/trace-events";
import { emitTrace, traceContext, type TraceContext } from "./trace.context.js";
import type { TraceSink } from "./trace.events.js";

export const createRequestTraceMiddleware =
  (sink: TraceSink): RequestHandler =>
  (request, reply, next) => {
    // Fixed inference route only; never persist user-supplied URLs or methods.
    if (
      request.method !== "POST" ||
      !/^\/v1\/chat\/completions\/?$/i.test(request.path)
    ) {
      next();
      return;
    }

    const start = performance.now();
    const sessionId = traceSessionIdSchema.safeParse(
      request.headers["x-tomato-session-id"],
    ).data;
    const context: TraceContext = {
      sink,
      requestId: request.requestId,
      sessionId,
      identity: () => request.identity,
      sequence: { value: 0 },
    };
    let finished = false;
    const finish = (cancelled: boolean) => {
      if (finished) return;

      finished = true;
      traceContext.run(context, () =>
        emitTrace({
          kind: "request",
          httpStatus: reply.statusCode,
          status: cancelled
            ? "cancelled"
            : reply.locals.traceFailed || reply.statusCode >= 400
              ? "error"
              : "success",
          durationMs: performance.now() - start,
        }),
      );
    };

    reply.once("finish", () => finish(false));
    reply.once("close", () => finish(!reply.writableFinished));
    traceContext.run(context, next);
  };
