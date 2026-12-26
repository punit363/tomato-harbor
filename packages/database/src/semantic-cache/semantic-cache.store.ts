import {
  semanticCachePutSchema,
  semanticCacheSearchSchema,
  type SemanticCacheMatch,
} from "@tomato/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  vectorTransaction,
  insertVectorCandidate,
} from "../vectors/vector.persistence.js";
import { vectorLiteral } from "../vectors/vector.validation.js";
import { VectorStoreError } from "../vectors/vector.types.js";
import type { SemanticCacheStore } from "./semantic-cache.types.js";

export const createSemanticCacheStore = (
  db: PrismaClient,
): SemanticCacheStore => ({
  put: async (input) => {
    const parsed = semanticCachePutSchema.safeParse(input);

    if (!parsed.success || Buffer.byteLength(parsed.data.content) > 65536)
      throw new VectorStoreError("invalid_vector_input");

    const value = parsed.data;
    const literal = vectorLiteral(value.vector);

    return vectorTransaction(db, async (tx) => {
      await insertVectorCandidate(tx, { ...value, literal });
      await tx.$executeRaw`
        INSERT INTO public.semantic_cache_entries
          (team_id, profile_id, candidate_id, context_hash, intent, model, content, expires_at)
        VALUES (${value.teamId}::uuid, ${value.profileId}, ${value.candidateId}::uuid,
          ${value.contextHash}, ${value.intent}, ${value.model}, ${value.content}, CURRENT_TIMESTAMP + (${value.ttlSeconds} * INTERVAL '1 second'))
        ON CONFLICT (team_id, profile_id, candidate_id) DO NOTHING`;

      const row = await tx.semanticCacheEntry.findUniqueOrThrow({
        where: {
          teamId_profileId_candidateId: {
            teamId: value.teamId,
            profileId: value.profileId,
            candidateId: value.candidateId,
          },
        },
      });

      if (
        row.contextHash !== value.contextHash ||
        row.intent !== value.intent ||
        row.model !== value.model ||
        row.content !== value.content ||
        row.expiresAt.getTime() - row.createdAt.getTime() !==
          value.ttlSeconds * 1000
      )
        throw new VectorStoreError("vector_candidate_conflict");

      return { ...row, intent: value.intent };
    });
  },

  search: async (input) => {
    const parsed = semanticCacheSearchSchema.safeParse(input);

    if (!parsed.success) throw new VectorStoreError("invalid_vector_input");

    const value = parsed.data;
    const literal = vectorLiteral(value.vector);

    return vectorTransaction(db, async (tx) => {
      const rows = await tx.$queryRaw<SemanticCacheMatch[]>`
        SELECT answer.team_id AS "teamId", answer.profile_id AS "profileId", answer.candidate_id AS "candidateId",
          answer.context_hash AS "contextHash", answer.intent, answer.model, answer.content,
          answer.created_at AS "createdAt", answer.expires_at AS "expiresAt",
          1 - (candidate.embedding <=> ${literal}::public.vector) AS similarity
        FROM public.semantic_cache_entries answer
        JOIN public.embedding_candidates candidate USING (team_id, profile_id, candidate_id)
        JOIN public.teams team ON team.id = answer.team_id AND team.active
        WHERE answer.team_id = ${value.teamId}::uuid AND answer.profile_id = ${value.profileId}
          AND answer.context_hash = ${value.contextHash} AND answer.intent = ${value.intent}
          AND answer.expires_at > CURRENT_TIMESTAMP
          AND 1 - (candidate.embedding <=> ${literal}::public.vector) >= ${value.minSimilarity}
        ORDER BY candidate.embedding <=> ${literal}::public.vector, answer.candidate_id
        LIMIT 1`;

      return rows.map((row) => ({
        ...row,
        similarity: Math.max(-1, Math.min(1, row.similarity)),
      }));
    });
  },

  pruneExpired: () =>
    vectorTransaction(db, async (tx) => {
      // Delete only vectors with expired answer bindings, never general-purpose vectors.
      const count = await tx.$executeRaw`
      WITH expired AS (
        SELECT team_id, profile_id, candidate_id FROM public.semantic_cache_entries
        WHERE expires_at <= CURRENT_TIMESTAMP ORDER BY expires_at, candidate_id LIMIT 500
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM public.embedding_candidates candidate USING expired
      WHERE candidate.team_id = expired.team_id AND candidate.profile_id = expired.profile_id
        AND candidate.candidate_id = expired.candidate_id`;

      return count;
    }),
});
