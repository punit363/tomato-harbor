import type { RequestHandler } from "express";
import { traceContext } from "../tracing/trace.context.js";

export const evaluationMode: RequestHandler = (request, reply, next) => {
  if (request.get("x-tomato-eval") !== "pinned") {
    next();

    return;
  }

  const context = traceContext.getStore();
  const accounting = {
    nanorupees: 0n,
    uncertain: false,
    reservations: new Set<string>(),
    pricingVersions: new Set<string>(),
  };
  const json = reply.json.bind(reply);

  if (context) context.evaluationAccounting = accounting;

  // Pinned evaluations are buffered requests; add confirmed accounting after all attempts finalize.
  reply.json = (body: unknown) => {
    const known = context !== undefined && !accounting.uncertain;

    reply.header(
      "x-tomato-eval-cost-status",
      known ? "confirmed" : "uncertain",
    );

    if (known)
      reply.header(
        "x-tomato-eval-cost-nanorupees",
        accounting.nanorupees.toString(),
      );

    if (accounting.pricingVersions.size === 1)
      reply.header(
        "x-tomato-eval-pricing-version",
        [...accounting.pricingVersions][0]!,
      );

    return json(body);
  };

  if (request.body?.stream === true) {
    reply
      .status(400)
      .json({ error: { code: "evaluation_stream_unsupported" } });

    return;
  }

  next();
};
