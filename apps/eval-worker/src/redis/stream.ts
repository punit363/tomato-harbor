import { StreamGroupExists, type EvaluationRedis } from "./client.js";

export interface StreamMessage {
  id: string;
  fields: string[];
}

export interface EvaluationStream {
  enqueue: (runId: string) => Promise<void>;
  initialize: () => Promise<void>;
  read: () => Promise<StreamMessage[]>;
  reclaim: (
    cursor: string,
  ) => Promise<{ cursor: string; messages: StreamMessage[]; deleted: number }>;
  acknowledge: (id: string) => Promise<void>;
}

const redisList = (input: unknown): unknown[] => {
  // Lua cjson represents an empty Redis array as an empty object.
  if (
    input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).length === 0
  )
    return [];

  if (!Array.isArray(input)) throw new Error("Invalid stream response");

  return input;
};

const messages = (value: unknown): StreamMessage[] => {
  const input = redisList(value);

  if (!Array.isArray(input)) throw new Error("Invalid stream response");

  return input.map((entry) => {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== "string" ||
      !/^\d{1,20}-\d{1,20}$/.test(entry[0]) ||
      !Array.isArray(entry[1]) ||
      !entry[1].every((field: unknown) => typeof field === "string")
    )
      throw new Error("Invalid stream message");

    return { id: entry[0], fields: entry[1] };
  });
};

// Encode replies inside Redis so Bun RESP normalization cannot change nested shapes.
const readScript = `local result = redis.call('XREADGROUP', 'GROUP', ARGV[1], ARGV[2], 'COUNT', 1, 'STREAMS', KEYS[1], '>'); if not result then return '[]' end; return cjson.encode(result[1][2])`;
const claimScript = `return cjson.encode(redis.call('XAUTOCLAIM', KEYS[1], ARGV[1], ARGV[2], ARGV[3], ARGV[4], 'COUNT', 1))`;

const parse = (value: unknown): unknown => {
  if (typeof value !== "string") throw new Error("Invalid stream response");

  return JSON.parse(value);
};

export const createEvaluationStream = (
  redis: EvaluationRedis,
  consumer: string,
  options = {
    stream: "tomato:stream:evaluations",
    group: "tomato:evaluation-runs-v1",
    minIdleMs: 120_000,
  },
): EvaluationStream => ({
  enqueue: async (runId) => {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(runId))
      throw new Error("Invalid evaluation job");

    await redis.send("XADD", [options.stream, "*", "runId", runId]);
  },

  initialize: async () => {
    try {
      await redis.send("XGROUP", [
        "CREATE",
        options.stream,
        options.group,
        "0",
        "MKSTREAM",
      ]);
    } catch (error) {
      if (!(error instanceof StreamGroupExists)) throw error;
    }
  },

  read: async () =>
    messages(
      parse(
        await redis.send("EVAL", [
          readScript,
          "1",
          options.stream,
          options.group,
          consumer,
        ]),
      ),
    ),
  reclaim: async (cursor) => {
    const value = parse(
      await redis.send("EVAL", [
        claimScript,
        "1",
        options.stream,
        options.group,
        consumer,
        String(options.minIdleMs),
        cursor,
      ]),
    );

    if (
      !Array.isArray(value) ||
      typeof value[0] !== "string" ||
      !/^\d{1,20}-\d{1,20}$/.test(value[0]) ||
      value.length !== 3
    )
      throw new Error("Invalid pending recovery response");

    return {
      cursor: value[0],
      messages: messages(value[1]),
      deleted: redisList(value[2]).length,
    };
  },

  acknowledge: async (id) => {
    const count = await redis.send("XACK", [options.stream, options.group, id]);

    if (count !== 0 && count !== 1)
      throw new Error("Invalid stream acknowledgment");

    await redis.send("XDEL", [options.stream, id]);
  },
});
