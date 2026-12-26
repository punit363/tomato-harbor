import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import {
  VectorStoreError,
  type VectorCandidate,
  type VectorMatch,
  type VectorStore,
} from "./vector.types.js";
import { vectorKey, vectorPut, vectorSearch } from "./vector.validation.js";

const transaction = async <T>(
  db: PrismaClient,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;
        await tx.$executeRaw`SET LOCAL lock_timeout = '2000ms'`;

        return run(tx);
      },
      { maxWait: 2000, timeout: 8000 },
    );
  } catch (error) {
    if (error instanceof VectorStoreError) throw error;

    // Driver diagnostics can contain connection details or the serialized vector.
    throw new VectorStoreError("vector_store_unavailable");
  }
};

export const createVectorStore = (db: PrismaClient): VectorStore => ({
  put: async (input) => {
    const value = vectorPut(input);

    return transaction(db, async (tx) => {
      const teams = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM public.teams WHERE id = ${value.teamId}::uuid AND active FOR SHARE`;

      if (!teams.length) throw new VectorStoreError("vector_team_unavailable");

      const rows = await tx.$queryRaw<VectorCandidate[]>`
        INSERT INTO public.embedding_candidates (team_id, profile_id, candidate_id, embedding)
        VALUES (${value.teamId}::uuid, ${value.profileId}, ${value.candidateId}::uuid, ${value.literal}::public.vector)
        ON CONFLICT (team_id, profile_id, candidate_id) DO UPDATE
          SET candidate_id = EXCLUDED.candidate_id
          WHERE embedding_candidates.embedding = EXCLUDED.embedding
        RETURNING candidate_id AS "candidateId", created_at AS "createdAt"`;

      if (!rows[0]) throw new VectorStoreError("vector_candidate_conflict");

      return rows[0];
    });
  },

  search: async (input) => {
    const value = vectorSearch(input);

    return transaction(db, async (tx) => {
      const rows = await tx.$queryRaw<VectorMatch[]>`
        SELECT candidate.candidate_id AS "candidateId", candidate.created_at AS "createdAt",
          1 - (candidate.embedding <=> ${value.literal}::public.vector) AS similarity
        FROM public.embedding_candidates candidate
        JOIN public.teams team ON team.id = candidate.team_id AND team.active
        WHERE candidate.team_id = ${value.teamId}::uuid AND candidate.profile_id = ${value.profileId}
        ORDER BY candidate.embedding <=> ${value.literal}::public.vector, candidate.candidate_id
        LIMIT ${value.limit}`;

      return rows.map((row) => {
        if (!Number.isFinite(row.similarity))
          throw new VectorStoreError("vector_store_unavailable");

        return {
          ...row,
          similarity: Math.max(-1, Math.min(1, row.similarity)),
        };
      });
    });
  },

  remove: async (input) => {
    const value = vectorKey(input);

    // Inactive-team cleanup is permitted; deletion never returns a vector or answer.
    return transaction(db, async (tx) => {
      const removed = await tx.$executeRaw`
        DELETE FROM public.embedding_candidates
        WHERE team_id = ${value.teamId}::uuid AND profile_id = ${value.profileId}
          AND candidate_id = ${value.candidateId}::uuid`;

      return removed > 0;
    });
  },
});
