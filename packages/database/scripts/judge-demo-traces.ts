import { judgeDemo, type TraceEvent } from "@tomato/contracts";

const base = {
  schemaVersion: 1,
  teamId: judgeDemo.teamId,
  preferredProvider: "openai",
  routingStrategy: "priority",
} as const;

export const demoReservationId = "00000000-0000-4000-8000-000000000121";
export const demoSpend = {
  createdAt: new Date("2026-12-27T16:57:55.031Z"),
  inputTokens: 13,
  outputTokens: 1,
  nanorupees: 475_000n,
} as const;

const fallback = {
  requestId: "00000000-0000-4000-8000-000000000111",
  provider: "gemini",
  fallback: true,
} as const;

export const judgeDemoTraces: TraceEvent[] = [
  {
    ...base,
    ...fallback,
    eventId: "00000000-0000-4000-8000-000000000131",
    attemptId: "00000000-0000-4000-8000-000000000141",
    occurredAt: "2026-12-27T16:57:55.030Z",
    kind: "attempt",
    status: "success",
    ordinal: 1,
    durationMs: 2250.7,
  },
  {
    ...base,
    ...fallback,
    eventId: "00000000-0000-4000-8000-000000000132",
    attemptId: "00000000-0000-4000-8000-000000000141",
    reservationId: demoReservationId,
    occurredAt: demoSpend.createdAt.toISOString(),
    kind: "budget",
    status: "settled",
    inputTokens: demoSpend.inputTokens,
    cachedInputTokens: 0,
    outputTokens: demoSpend.outputTokens,
    totalNanorupees: String(demoSpend.nanorupees),
  },
  {
    ...base,
    ...fallback,
    eventId: "00000000-0000-4000-8000-000000000133",
    occurredAt: "2026-12-27T16:57:55.033Z",
    kind: "request",
    status: "success",
    httpStatus: 200,
    durationMs: 2260.3,
    fallbackAttempted: true,
    routeAttempts: 1,
    cacheExact: "bypass",
    cacheSemantic: "bypass",
    piiStatus: "clean",
    topicsStatus: "allowed",
  },
  {
    ...base,
    requestId: "00000000-0000-4000-8000-000000000112",
    eventId: "00000000-0000-4000-8000-000000000134",
    occurredAt: "2026-12-27T17:01:00.000Z",
    kind: "request",
    status: "success",
    httpStatus: 200,
    durationMs: 18,
    cacheExact: "hit",
    cacheSemantic: "bypass",
    piiStatus: "clean",
    topicsStatus: "allowed",
  },
  {
    ...base,
    requestId: "00000000-0000-4000-8000-000000000113",
    eventId: "00000000-0000-4000-8000-000000000135",
    occurredAt: "2026-12-27T17:04:00.000Z",
    kind: "request",
    status: "error",
    httpStatus: 400,
    durationMs: 12,
    topicsStatus: "blocked",
    piiStatus: "redacted",
  },
];
