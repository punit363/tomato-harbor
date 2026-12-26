import type { ChatRequest } from "../../providers/provider.types.js";
import { traceContext } from "../../tracing/trace.context.js";
import { PiiRedactionError } from "./pii.types.js";
import { PII_VERSION, redactRequest } from "./redact-request.js";

export const redactForInference = (input: ChatRequest): ChatRequest => {
  const trace = traceContext.getStore();

  try {
    const redacted = redactRequest(input);

    if (trace) {
      trace.pii = {
        piiVersion: redacted.version,
        redactions: redacted.counts,
        piiStatus: Object.values(redacted.counts).some((count) => count > 0)
          ? "redacted"
          : "clean",
      };
    }

    return redacted.request;
  } catch (error) {
    if (trace && error instanceof PiiRedactionError) {
      // A rejected partial traversal has no complete count; never claim zero redactions.
      trace.pii = { piiVersion: PII_VERSION, piiStatus: "rejected" };
    }

    throw error;
  }
};
