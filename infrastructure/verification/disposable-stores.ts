import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";

export const root = resolve(import.meta.dir, "../..");

export const run = async (
  command: string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
) => {
  const child = Bun.spawn(command, {
    cwd: options.cwd ?? root,
    env: options.env ?? process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, output] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);

  if (code !== 0) throw new Error(`${command[0]} exited with status ${code}`);

  return output.trim();
};

export const waitFor = async <T>(
  description: string,
  probe: () => Promise<T | false>,
  timeout = 30_000,
) => {
  const deadline = performance.now() + timeout;

  while (performance.now() < deadline) {
    const value = await probe();

    if (value !== false) return value;

    await Bun.sleep(150);
  }

  throw new Error(`${description} did not become ready`);
};

export const withDisposableStores = async (
  check: (urls: { databaseUrl: string; redisUrl: string }) => Promise<void>,
) => {
  const contextEndpoint = await run([
    "docker",
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}",
  ]);
  const endpoint = process.env.DOCKER_CONTEXT
    ? contextEndpoint
    : process.env.DOCKER_HOST || contextEndpoint;

  if (!endpoint.startsWith("unix://") && !endpoint.startsWith("npipe://"))
    throw new Error("Verification requires a local Docker socket");

  const id = randomUUID().slice(0, 8);
  const postgres = `tomato-release-${id}-postgres`;
  const redis = `tomato-release-${id}-redis`;
  const password = randomBytes(24).toString("base64url");
  const started: string[] = [];

  const start = async (
    name: string,
    port: number,
    options: string[],
    env?: Record<string, string>,
  ) => {
    const container = await run(
      [
        "docker",
        "run",
        "--detach",
        "--rm",
        "--name",
        name,
        "--publish",
        `127.0.0.1::${port}`,
        ...options,
      ],
      { env },
    );

    if (!/^[a-f0-9]{64}$/.test(container))
      throw new Error("Unexpected local container identifier");

    started.push(container);

    const binding = await run(["docker", "port", container, `${port}/tcp`]);
    const mapped = /^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1];

    if (!mapped) throw new Error("Unexpected disposable store port binding");

    return mapped;
  };

  try {
    const dbPort = await start(
      postgres,
      5432,
      [
        "-e",
        "POSTGRES_PASSWORD",
        "-e",
        "POSTGRES_USER=tomato",
        "-e",
        "POSTGRES_DB=tomato_release",
        "pgvector/pgvector:1.0.0-pg17-bookworm",
      ],
      { ...process.env, POSTGRES_PASSWORD: password },
    );
    const redisPort = await start(redis, 6379, [
      "redis:7.4.12-alpine",
      "redis-server",
      "--appendonly",
      "yes",
    ]);

    await waitFor("PostgreSQL", async () => {
      try {
        await run([
          "docker",
          "exec",
          postgres,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          "tomato",
          "-d",
          "tomato_release",
        ]);

        return true;
      } catch {
        return false;
      }
    });

    await check({
      databaseUrl: `postgresql://tomato:${password}@127.0.0.1:${dbPort}/tomato_release`,
      redisUrl: `redis://127.0.0.1:${redisPort}`,
    });
  } finally {
    const cleanup = await Promise.allSettled(
      started.map((container) => run(["docker", "stop", container])),
    );

    if (cleanup.some((result) => result.status === "rejected"))
      console.error("A disposable release container could not be stopped");
  }
};
