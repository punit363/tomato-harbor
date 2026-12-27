import { createHash } from "node:crypto";
import { traceEventSchema, type TraceEvent } from "@tomato/contracts";
import type { PrismaClient, Prisma } from "./generated/prisma/client.js";

export type TraceRejectionReason =
  | "invalid_fields"
  | "oversized_payload"
  | "invalid_json"
  | "invalid_event"
  | "event_id_conflict";

export interface TraceRejectionInput {
  stream: string;
  messageId: string;
  reason: TraceRejectionReason;
  payloadHash: string;
}

export interface TraceStore {
  persist: (
    event: TraceEvent,
  ) => Promise<"inserted" | "duplicate" | "conflict">;
  reject: (input: TraceRejectionInput) => Promise<void>;
}

export const createTraceStore = (db: PrismaClient): TraceStore => ({
  persist: async (input) => {
    // Validate independently at the persistence boundary; never store arbitrary JSON.
    const parsed = traceEventSchema.safeParse(input);

    if (!parsed.success) throw new Error("Invalid trace event");

    const event = parsed.data;
    const canonical = JSON.stringify(
      Object.fromEntries(
        Object.entries(event)
          .filter(([, value]) => value !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    );
    const fingerprint = createHash("sha256").update(canonical).digest("hex");

    return db.$transaction(
      async (tx) => {
        const inserted = await tx.traceRecord.createMany({
          data: [
            {
              eventId: event.eventId,
              requestId: event.requestId,
              teamId: event.teamId ?? null,
              sessionId: event.sessionId ?? null,
              kind: event.kind,
              occurredAt: new Date(event.occurredAt),
              fingerprint,
              event: JSON.parse(canonical) as Prisma.InputJsonObject,
            },
          ],
          skipDuplicates: true,
        });

        if (inserted.count) return "inserted";

        const existing = await tx.traceRecord.findUnique({
          where: { eventId: event.eventId },
          select: { fingerprint: true },
        });

        if (!existing) throw new Error("Trace persistence unavailable");

        return existing.fingerprint === fingerprint ? "duplicate" : "conflict";
      },
      { maxWait: 2000, timeout: 5000 },
    );
  },
  reject: async (input) => {
    if (
      input.stream.length > 200 ||
      !/^\d{1,20}-\d{1,20}$/.test(input.messageId) ||
      !/^[a-f0-9]{64}$/.test(input.payloadHash) ||
      ![
        "invalid_fields",
        "oversized_payload",
        "invalid_json",
        "invalid_event",
        "event_id_conflict",
      ].includes(input.reason)
    )
      throw new Error("Invalid trace rejection");

    await db.$transaction(
      (tx) =>
        tx.traceRejection.createMany({ data: [input], skipDuplicates: true }),
      { maxWait: 2000, timeout: 5000 },
    );
  },
});
