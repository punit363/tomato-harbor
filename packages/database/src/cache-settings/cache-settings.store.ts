import {
  cacheSettingsSchema,
  defaultCacheSettings,
  type CacheSettingsView,
} from "@tomato/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import { vectorTransaction } from "../vectors/vector.persistence.js";
import {
  CacheSettingsError,
  type CacheSettingsStore,
} from "./cache-settings.types.js";

const view = (
  teamId: string,
  saved: { revision: number; config: unknown; updatedAt: Date } | null,
): CacheSettingsView => ({
  teamId,
  revision: saved?.revision ?? 0,
  ...(saved ? cacheSettingsSchema.parse(saved.config) : defaultCacheSettings),
  updatedAt: saved?.updatedAt.toISOString() ?? null,
});

export const createCacheSettingsStore = (
  db: PrismaClient,
): CacheSettingsStore => ({
  get: async (teamId) => {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(teamId))
      throw new CacheSettingsError("invalid_cache_settings");

    try {
      return await vectorTransaction(db, async (tx) => {
        const team = await tx.team.findFirst({
          where: { id: teamId, active: true },
          select: { cacheSettings: true },
        });

        return team ? view(teamId, team.cacheSettings) : undefined;
      });
    } catch {
      throw new CacheSettingsError("cache_settings_unavailable");
    }
  },
  configure: async (teamId, expectedRevision, settings) => {
    const parsed = cacheSettingsSchema.safeParse(settings);

    if (
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(teamId) ||
      !parsed.success ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= 2147483647
    )
      throw new CacheSettingsError("invalid_cache_settings");

    try {
      // Return the conflict from inside the shared transaction so its error remains typed.
      const result = await vectorTransaction(db, async (tx) => {
        const teams = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active FOR UPDATE`;

        if (!teams.length) return undefined;

        const current = await tx.teamCacheSettings.findUnique({
          where: { teamId },
        });

        if ((current?.revision ?? 0) !== expectedRevision)
          return "conflict" as const;

        const data = { revision: expectedRevision + 1, config: parsed.data };
        const saved = await tx.teamCacheSettings.upsert({
          where: { teamId },
          create: { teamId, ...data },
          update: data,
        });

        return view(teamId, saved);
      });

      if (result === "conflict")
        throw new CacheSettingsError("cache_settings_revision_conflict");

      return result;
    } catch (error) {
      if (error instanceof CacheSettingsError) throw error;

      throw new CacheSettingsError("cache_settings_unavailable");
    }
  },
});
