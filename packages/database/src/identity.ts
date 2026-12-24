import type { createDatabase } from "./index.js";

export interface KeyMaterial {
  digest: string;
  prefix: string;
  name: string;
  rpm: number | null;
}
export interface Identity {
  teamId: string;
  keyId: string;
  rpm: number | null;
}
export interface IdentityStore {
  authenticate(digest: string): Promise<Identity | undefined>;
  createTeam(
    name: string,
    key: KeyMaterial,
  ): Promise<{ teamId: string; keyId: string }>;
  issueKey(teamId: string, key: KeyMaterial): Promise<string | undefined>;
  rotateKey(
    teamId: string,
    keyId: string,
    key: KeyMaterial,
  ): Promise<string | undefined>;
  revokeKey(teamId: string, keyId: string): Promise<boolean>;
}
type Database = ReturnType<typeof createDatabase>["db"];
export const createIdentityStore = (db: Database): IdentityStore => {
  return {
    authenticate: async (digest) => {
      const key = await db.apiKey.findFirst({
        where: { digest, revokedAt: null, team: { active: true } },
        select: { id: true, teamId: true, rpm: true },
      });

      return key
        ? { keyId: key.id, teamId: key.teamId, rpm: key.rpm }
        : undefined;
    },
    createTeam: async (name, key) => {
      const team = await db.team.create({
        data: { name, keys: { create: key } },
        select: { id: true, keys: { select: { id: true } } },
      });

      return { teamId: team.id, keyId: team.keys[0]!.id };
    },
    issueKey: async (teamId, key) => {
      return db.$transaction(async (tx) => {
        const teams = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active = true FOR UPDATE`;

        if (!teams.length) return undefined;

        const created = await tx.apiKey.create({
          data: { ...key, teamId },
          select: { id: true },
        });

        return created.id;
      });
    },
    rotateKey: async (teamId, keyId, key) => {
      return db.$transaction(async (tx) => {
        const teams = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active = true FOR UPDATE`;

        if (!teams.length) return undefined;

        const changed = await tx.apiKey.updateMany({
          where: { id: keyId, teamId, revokedAt: null },
          data: { revokedAt: new Date() },
        });

        if (!changed.count) return undefined;

        const created = await tx.apiKey.create({
          data: { ...key, teamId },
          select: { id: true },
        });

        return created.id;
      });
    },
    revokeKey: async (teamId, keyId) => {
      await db.apiKey.updateMany({
        where: { id: keyId, teamId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      return (await db.apiKey.count({ where: { id: keyId, teamId } })) > 0;
    },
  };
};
