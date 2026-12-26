import { randomUUID } from "node:crypto";
import type { TraceEvent } from "@tomato/contracts";
import type { TraceStore, TraceRejectionInput } from "@tomato/database";
import type { StreamMessage, TraceStream } from "../src/redis/stream.js";

export const event = (): TraceEvent => ({
  schemaVersion: 1,
  eventId: randomUUID(),
  requestId: randomUUID(),
  occurredAt: new Date().toISOString(),
  kind: "request",
  status: "success",
  httpStatus: 200,
});

export const message = (
  value: unknown = event(),
  id = "1-0",
): StreamMessage => ({ id, fields: ["event", JSON.stringify(value)] });

export const fixture = () => {
  const records = new Map<string, string>();
  const rejections: TraceRejectionInput[] = [];
  const acknowledged: string[] = [];
  const newMessages: StreamMessage[] = [];
  const pending: StreamMessage[] = [];
  const order: string[] = [];

  const store: TraceStore = {
    persist: async (value) => {
      order.push("persist");

      const raw = JSON.stringify(value);
      const previous = records.get(value.eventId);

      if (previous) return previous === raw ? "duplicate" : "conflict";

      records.set(value.eventId, raw);
      return "inserted";
    },
    reject: async (input) => {
      order.push("reject");
      rejections.push(input);
    },
  };

  const stream: TraceStream = {
    initialize: async () => {
      order.push("initialize");
    },
    reclaim: async () => ({
      cursor: "0-0",
      messages: pending.splice(0),
      deleted: 0,
    }),
    read: async () => newMessages.splice(0),
    acknowledge: async (id) => {
      order.push("ack");
      acknowledged.push(id);
    },
  };

  return {
    records,
    rejections,
    acknowledged,
    newMessages,
    pending,
    order,
    store,
    stream,
  };
};
