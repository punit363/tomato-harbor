import { buildApp } from "./app.js";
import { readConfig } from "./config.js";

async function main() {
  const config = readConfig(process.env);
  const app = buildApp(config);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => process.exit(1), 10_000);
    deadline.unref();
    try {
      await app.close();
    } catch {
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
    }
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
  try {
    await app.listen({ host: config.GATEWAY_HOST, port: config.GATEWAY_PORT });
  } catch {
    await app.close();
    throw new Error("Gateway could not listen on the configured address");
  }
}

main().catch((error) => {
  // Only errors constructed here or in readConfig may reach this boundary.
  console.error(
    error instanceof Error ? error.message : "Gateway startup failed",
  );
  process.exitCode = 1;
});
