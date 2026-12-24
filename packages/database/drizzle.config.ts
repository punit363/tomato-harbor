import { defineConfig } from "drizzle-kit";

// Generation is offline and requires no database credentials.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
  strict: true,
});
