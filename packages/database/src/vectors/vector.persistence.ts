import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { VectorStoreError, type VectorCandidate } from "./vector.types.js";
import type { vectorPut } from "./vector.validation.js";

export const vectorTransaction = async <T>(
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

export const insertVectorCandidate = async (
  tx: Prisma.TransactionClient,
  value: ReturnType<typeof vectorPut>,
): Promise<VectorCandidate> => {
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
};
