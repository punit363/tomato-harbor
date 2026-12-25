import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const diff = [
  "migrate",
  "diff",
  "--from-config-datasource",
  "--to-schema",
  "prisma/schema.prisma",
  "--exit-code",
];

const run = (args: string[]): Promise<void> => {
  return new Promise((resolve, reject) => {
    // Bun launches this wrapper, so Prisma runs under the same Bun executable.
    const child = spawn(
      process.execPath,
      [require.resolve("prisma/build/index.js"), ...args],
      { stdio: "ignore" },
    );

    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error("Prisma operation failed")),
    );
  });
};

const main = async () => {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

  if (process.argv.includes("--baseline")) {
    // Refuse to mark a mismatched or empty database as already migrated.
    await run(diff);
    await run(["migrate", "resolve", "--applied", "0000_initial"]);
  } else if (process.argv.includes("--check")) {
    await run(diff);
  } else {
    await run(["migrate", "deploy"]);
  }

  console.log("Prisma migration operation completed");
};

main().catch(() => {
  // Prisma CLI diagnostics may contain database connection details.
  console.error(
    "Prisma operation failed; check schema drift, migration state, connectivity and credentials",
  );
  process.exitCode = 1;
});
