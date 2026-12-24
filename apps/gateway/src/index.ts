import { createDatabase, createIdentityStore } from "@tomato/database";
import { buildApp } from "./app.js";
import { readConfig } from "./config.js";

async function main() {
  const config = readConfig(process.env);
  const database = config.DATABASE_URL
    ? createDatabase(config.DATABASE_URL)
    : undefined;
  database?.pool.on("error", () =>
    console.error("Database connection failure"),
  );
  const app = buildApp(
    config,
    database ? createIdentityStore(database.db) : undefined,
  );
  app.addHook("onClose", async () => {
    await database?.close();
  });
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
