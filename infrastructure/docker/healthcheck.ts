import { RedisClient } from "bun";
import { createDatabase } from "../../packages/database/dist/index.js";

const environmentValue = (name: string) => {
  const value = process.env[name];

  if (!value) throw new Error("Missing probe configuration");

  return value;
};

const checkDatabase = async () => {
  const connection = createDatabase(environmentValue("DATABASE_URL"));

  try {
    await connection.pool.query("SELECT 1");
  } finally {
    await connection.close();
  }
};

const checkRedis = async () => {
  const client = new RedisClient(environmentValue("REDIS_URL"), {
    connectionTimeout: 1200,
    autoReconnect: false,
    maxRetries: 0,
    enableOfflineQueue: false,
  });

  try {
    await client.connect();

    if ((await client.send("PING", [])) !== "PONG") {
      throw new Error("Queue did not answer its probe");
    }
  } finally {
    client.close();
  }
};

const checkHttp = async (url: string) => {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(2300),
  });

  await response.body?.cancel();

  if (!response.ok) throw new Error("Service did not answer its probe");
};

const check = (argument: string) => {
  if (argument === "--db") return checkDatabase();

  if (argument === "--redis") return checkRedis();

  return checkHttp(argument);
};

try {
  const probes = process.argv.slice(2);

  if (!probes.length) throw new Error("No health probe requested");

  await Promise.all(probes.map(check));
} catch {
  console.error("A required component did not answer its health probe");
  process.exitCode = 1;
}
