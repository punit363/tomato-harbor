import type { RedisCommands } from "../redis/redis.types.js";
import { SHADOW_GROUP, SHADOW_STREAM, shadowJobSchema } from "./shadow-job.js";

const initialize = `local result = redis.pcall('XGROUP', 'CREATE', KEYS[1], ARGV[1], '0', 'MKSTREAM')
if type(result) == 'table' and result.err and not string.match(result.err, '^BUSYGROUP') then
  return redis.error_reply('Shadow group initialization failed')
end
return 1`;
const read = `local rows = redis.call('XREADGROUP', 'GROUP', ARGV[1], ARGV[2], 'COUNT', 1, 'STREAMS', KEYS[1], '>')
return rows and cjson.encode(rows[1][2]) or '[]'`;
const reclaim = `local rows = redis.call('XAUTOCLAIM', KEYS[1], ARGV[1], ARGV[2], 20000, ARGV[3], 'COUNT', 1)
return cjson.encode(rows)`;

export const createShadowConsumer = (redis: RedisCommands, name: string) => {
  let cursor = "0-0";

  const command = (script: string, ...args: string[]) =>
    redis.send("EVAL", [script, "1", SHADOW_STREAM, SHADOW_GROUP, ...args]);

  const next = async () => {
    const claimed = await command(reclaim, name, cursor);

    if (typeof claimed !== "string") throw new Error("Shadow recovery failed");

    const [nextCursor, pending] = JSON.parse(claimed);

    if (typeof nextCursor !== "string")
      throw new Error("Shadow cursor unavailable");

    cursor = nextCursor;

    const rows = pending?.length
      ? pending
      : JSON.parse(String(await command(read, name)));
    const [id, fields] = rows[0] ?? [];

    if (typeof id !== "string" || !/^\d+-\d+$/.test(id)) return;

    let payload: unknown;

    if (
      Array.isArray(fields) &&
      fields.length === 2 &&
      fields[0] === "job" &&
      typeof fields[1] === "string" &&
      fields[1].length <= 2048
    ) {
      try {
        payload = JSON.parse(fields[1]);
      } catch {
        // Acknowledge malformed messages to avoid poison retries.
      }
    }

    return { id, job: shadowJobSchema.safeParse(payload).data };
  };

  return {
    initialize: () => command(initialize),
    next,
    acknowledge: async (id: string) => {
      await redis.send("XACK", [SHADOW_STREAM, SHADOW_GROUP, id]);
      await redis.send("XDEL", [SHADOW_STREAM, id]);
    },
  };
};
