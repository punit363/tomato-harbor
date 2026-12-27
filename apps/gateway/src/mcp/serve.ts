import { z } from "zod";
import type { OperatorRead } from "./tools.js";
import { serveStdio } from "./stdio.js";

const env = z.object({
  MCP_GATEWAY_ORIGIN: z.url(),
  MCP_READ_API_KEY: z.string().trim().min(32).max(4096),
});

export const createOperatorReader = (
  origin: URL,
  key: string,
): OperatorRead => {
  if (
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    (origin.protocol !== "https:" &&
      origin.origin !== "http://gateway:4000" &&
      !(
        origin.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)
      ))
  )
    throw new Error("Invalid operator gateway origin");

  return async (path, query) => {
    const url = new URL(`/api/admin/operator/${path}`, origin);

    url.search = query.toString();

    const response = await fetch(url, {
      method: "GET",
      headers: { authorization: `Bearer ${key}`, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      await response.body?.cancel();

      throw new Error("Operator request rejected");
    }

    return response.json();
  };
};

if (import.meta.main) {
  try {
    const config = env.parse(process.env);

    await serveStdio(
      createOperatorReader(
        new URL(config.MCP_GATEWAY_ORIGIN),
        config.MCP_READ_API_KEY,
      ),
    );
  } catch {
    console.error(
      "Tomato operator MCP could not start. Check the gateway origin and read-only credential.",
    );
    process.exitCode = 1;
  }
}
