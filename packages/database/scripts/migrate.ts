import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDatabase } from "../src/index.js";

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const database = createDatabase(connectionString);
  try {
    const client = await database.pool.connect();
    try {
      // Serialize migration runners using the same session as the migration.
      await client.query("SELECT pg_advisory_lock(80625105)");
      try {
        await migrate(drizzle(client), {
          migrationsFolder: fileURLToPath(
            new URL("../drizzle", import.meta.url),
          ),
        });
      } finally {
        await client.query("SELECT pg_advisory_unlock(80625105)");
      }
    } finally {
      client.release();
    }
  } finally {
    await database.close();
  }
  console.log("Database migrations are up to date");
}
main().catch(() => {
  // Driver diagnostics can contain connection credentials or customer values.
  console.error(
    "Database migration failed. Check connectivity, credentials and migration SQL.",
  );
  process.exitCode = 1;
});
