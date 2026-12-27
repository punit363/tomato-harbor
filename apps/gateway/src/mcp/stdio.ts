import { z } from "zod";
import { invokeTool, toolList, type OperatorRead } from "./tools.js";

const protocolVersions = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];
const rpc = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(256), z.number().int().safe()]).optional(),
  method: z.string().max(120),
  params: z.unknown().optional(),
});
const initialize = z.object({
  protocolVersion: z.string().max(20),
  capabilities: z.object({}),
  clientInfo: z.object({ name: z.string(), version: z.string() }),
});

const failure = (
  id: string | number | null,
  code: number,
  message: string,
) => ({ jsonrpc: "2.0", id, error: { code, message } });

export const createMcpSession = (read: OperatorRead) => {
  let state: "new" | "initializing" | "ready" = "new";

  return async (line: string) => {
    if (Buffer.byteLength(line) > 65_536)
      return failure(null, -32600, "Message too large");

    let message: unknown;

    try {
      message = JSON.parse(line);
    } catch {
      return failure(null, -32700, "Parse error");
    }

    const parsed = rpc.safeParse(message);

    if (!parsed.success) return failure(null, -32600, "Invalid request");

    const { id, method, params } = parsed.data;

    if (id === undefined) {
      if (method === "notifications/initialized" && state === "initializing")
        state = "ready";

      return;
    }

    const result = (value: unknown) => ({ jsonrpc: "2.0", id, result: value });

    if (method === "ping") return result({});

    if (method === "initialize") {
      const info = initialize.safeParse(params);

      if (!info.success || state !== "new")
        return failure(id, -32602, "Invalid initialization");

      state = "initializing";

      return result({
        protocolVersion: protocolVersions.includes(info.data.protocolVersion)
          ? info.data.protocolVersion
          : protocolVersions[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "tomato-operator", version: "1.0.0" },
      });
    }

    if (state !== "ready")
      return failure(id, -32000, "Session is not initialized");

    if (method === "tools/list") return result({ tools: toolList });

    if (method === "tools/call") return result(await invokeTool(params, read));

    return failure(id, -32601, "Method not found");
  };
};

// Limit retained bytes even if a client sends an unterminated oversized frame.
const frames = async function* () {
  let parts: Buffer[] = [];
  let bytes = 0;
  let oversized = false;

  for await (const value of process.stdin) {
    const chunk = Buffer.from(value);
    let cursor = 0;

    while (cursor < chunk.length) {
      const newline = chunk.indexOf(10, cursor);
      const end = newline === -1 ? chunk.length : newline;
      const size = end - cursor;

      if (bytes + size > 65_536) {
        oversized = true;
        parts = [];
      }

      if (!oversized && size) {
        parts.push(Buffer.from(chunk.subarray(cursor, end)));
        bytes += size;
      }

      if (newline !== -1) {
        yield oversized ? null : Buffer.concat(parts, bytes).toString("utf8");
        parts = [];
        bytes = 0;
        oversized = false;
      }

      cursor = end + 1;
    }
  }
};

export const serveStdio = async (read: OperatorRead) => {
  const handle = createMcpSession(read);

  for await (const line of frames()) {
    if (line !== null && !line.trim()) continue;

    const message =
      line === null
        ? failure(null, -32600, "Message too large")
        : await handle(line);

    if (message) {
      await new Promise<void>((resolve, reject) => {
        process.stdout.write(JSON.stringify(message) + "\n", (error) =>
          error ? reject(error) : resolve(),
        );
      });
    }
  }
};
