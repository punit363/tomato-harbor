import {
  vectorTransaction,
  insertVectorCandidate,
} from "./vector.persistence.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  VectorStoreError,
  type VectorMatch,
  type VectorStore,
} from "./vector.types.js";
import { vectorKey, vectorPut, vectorSearch } from "./vector.validation.js";

export const createVectorStore = (db: PrismaClient): VectorStore => ({
  put: async (input) => {
    const value = vectorPut(input);

    return vectorTransaction(db, (tx) => insertVectorCandidate(tx, value));
  },

  search: async (input) => {
    const value = vectorSearch(input);

    return vectorTransaction(db, async (tx) => {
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
    return vectorTransaction(db, async (tx) => {
      const removed = await tx.$executeRaw`
        DELETE FROM public.embedding_candidates
        WHERE team_id = ${value.teamId}::uuid AND profile_id = ${value.profileId}
          AND candidate_id = ${value.candidateId}::uuid`;

      return removed > 0;
    });
  },
});
