import { createHash } from "node:crypto";
import { traceEventSchema } from "@tomato/contracts";
import type { TraceStore, TraceRejectionReason } from "@tomato/database";
import type { StreamMessage } from "./redis/stream.js";

export const persistTraceMessage = async (
  message: StreamMessage,
  store: TraceStore,
  stream: string,
): Promise<"inserted" | "duplicate" | "rejected"> => {
  const raw =
    message.fields.length === 2 && message.fields[0] === "event"
      ? message.fields[1]
      : undefined;
  const payloadHash = createHash("sha256")
    .update(JSON.stringify(message.fields))
    .digest("hex");

  const reject = async (reason: TraceRejectionReason) => {
    await store.reject({ stream, messageId: message.id, reason, payloadHash });

    return "rejected" as const;
  };

  if (raw === undefined) return reject("invalid_fields");

  if (Buffer.byteLength(raw) > 8192) return reject("oversized_payload");

  let input: unknown;

  try {
    input = JSON.parse(raw);
  } catch {
    return reject("invalid_json");
  }

  const parsed = traceEventSchema.safeParse(input);

  if (!parsed.success) return reject("invalid_event");

  const result = await store.persist(parsed.data);

  return result === "conflict" ? reject("event_id_conflict") : result;
};
