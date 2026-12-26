import type { PrismaClient } from "./generated/prisma/client.js";

export interface DirectoryStore {
  teams: (
    after?: string,
  ) => Promise<{
    items: { id: string; name: string; active: boolean }[];
    next: string | null;
  }>;
  keys: (
    teamId: string,
    after?: string,
  ) => Promise<{
    items: {
      id: string;
      name: string;
      prefix: string;
      rpm: number | null;
      revokedAt: Date | null;
    }[];
    next: string | null;
  }>;
}

export const createDirectoryStore = (db: PrismaClient): DirectoryStore => ({
  teams: async (after) => {
    const rows = await db.team.findMany({
      where: after ? { id: { gt: after } } : {},
      orderBy: { id: "asc" },
      take: 51,
      select: { id: true, name: true, active: true },
    });

    return {
      items: rows.slice(0, 50),
      next: rows.length > 50 ? rows[49]!.id : null,
    };
  },
  keys: async (teamId, after) => {
    const rows = await db.apiKey.findMany({
      where: { teamId, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: "asc" },
      take: 51,
      select: {
        id: true,
        name: true,
        prefix: true,
        rpm: true,
        revokedAt: true,
      },
    });

    return {
      items: rows.slice(0, 50),
      next: rows.length > 50 ? rows[49]!.id : null,
    };
  },
});
