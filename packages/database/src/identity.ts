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
  contest?: true;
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
      // Delegated evaluation credentials share their creator's RPM identity and expire with the lease.
      const rows = await db.$queryRaw<
        (Omit<Identity, "contest"> & { contest: boolean })[]
      >`
        SELECT k.team_id AS "teamId",
          CASE WHEN r.id IS NULL THEN k.id ELSE r.creator_key_id END AS "keyId",
          CASE WHEN r.id IS NULL THEN k.rpm ELSE LEAST(30, k.rpm, c.rpm) END AS rpm,
          t.contest_expires_at IS NOT NULL AS contest
        FROM api_keys k
        JOIN teams t ON t.id = k.team_id
        LEFT JOIN evaluation_runs r ON r.team_id = k.team_id AND r.worker_key_id = k.id
        LEFT JOIN api_keys c ON c.team_id = r.team_id AND c.id = r.creator_key_id
        WHERE k.digest = ${digest} AND k.revoked_at IS NULL AND t.active
          AND (t.contest_expires_at IS NULL OR t.contest_expires_at > clock_timestamp())
          AND (r.id IS NULL OR (
            r.status = 'running' AND r.lease_until > clock_timestamp()
            AND r.started_at > clock_timestamp() - interval '30 minutes'
            AND c.id IS NOT NULL AND c.revoked_at IS NULL
          ))
        LIMIT 1`;

      if (!rows.length) return undefined;

      const { contest, ...identity } = rows[0]!;

      return contest ? { ...identity, contest: true } : identity;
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
