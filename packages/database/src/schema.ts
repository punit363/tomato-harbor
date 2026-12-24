import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  index,
  check,
} from "drizzle-orm/pg-core";

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    active: boolean("active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check("teams_name_nonempty", sql`length(trim(${table.name})) > 0`),
  ],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    // SHA-256 of the full randomly generated key; never persist the full key.
    digest: text("digest").notNull().unique(),
    prefix: text("prefix").notNull(),
    name: text("name").notNull(),
    // Null means unlimited. Zero intentionally blocks every request.
    rpm: integer("rpm").default(60),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("api_keys_team_id_idx").on(table.teamId),
    check("api_keys_digest_sha256", sql`${table.digest} ~ '^[0-9a-f]{64}$'`),
    check("api_keys_prefix_nonempty", sql`length(trim(${table.prefix})) > 0`),
    check("api_keys_name_nonempty", sql`length(trim(${table.name})) > 0`),
    check(
      "api_keys_rpm_nonnegative",
      sql`${table.rpm} IS NULL OR ${table.rpm} >= 0`,
    ),
  ],
);

export type Team = typeof teams.$inferSelect;
export type NewTeam = typeof teams.$inferInsert;
export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;
