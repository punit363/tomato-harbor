import {
  promptNameSchema,
  promptPromotionInputSchema,
  promptVersionSchema,
} from "@tomato/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import { vectorTransaction } from "../vectors/vector.persistence.js";
import type { StoredPromptVersion } from "./prompt-template.store.js";

export interface StoredPromptProduction extends StoredPromptVersion {
  revision: number;
  updatedAt: Date;
}

export interface PromptProductionOperations {
  getProduction: (
    teamId: string,
    name: string,
  ) => Promise<StoredPromptProduction | undefined>;
  setProduction: (
    teamId: string,
    name: string,
    input: { version: number; expectedRevision: number },
  ) => Promise<StoredPromptProduction | "conflict" | undefined>;
  listPromotions: (
    teamId: string,
    name: string,
    after?: number,
  ) => Promise<{
    items: {
      revision: number;
      version: number;
      previousVersion: number | null;
      changedAt: Date;
    }[];
    next: number | null;
  }>;
}

const scope = (teamId: string, name: string) => {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(teamId))
    throw new Error("Invalid prompt scope");

  promptNameSchema.parse(name);
};

export const createPromptProductionOperations = (
  db: PrismaClient,
): PromptProductionOperations => ({
  getProduction: async (teamId, name) => {
    scope(teamId, name);

    return vectorTransaction(db, async (tx) => {
      const saved = await tx.promptProduction.findFirst({
        where: { teamId, name, target: { prompt: { team: { active: true } } } },
        include: { target: true },
      });

      return saved
        ? {
            ...saved.target,
            revision: saved.revision,
            updatedAt: saved.updatedAt,
          }
        : undefined;
    });
  },

  setProduction: async (teamId, name, input) => {
    scope(teamId, name);

    const value = promptPromotionInputSchema.parse(input);

    return vectorTransaction(db, async (tx) => {
      const teams = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active FOR SHARE`;

      if (!teams.length) return undefined;

      const prompts = await tx.$queryRaw<
        { name: string }[]
      >`SELECT name FROM prompt_templates WHERE team_id = ${teamId}::uuid AND name = ${name} FOR UPDATE`;

      if (!prompts.length) return undefined;

      const current = await tx.promptProduction.findUnique({
        where: { teamId_name: { teamId, name } },
      });

      if (!current) return undefined;

      if (current.revision !== value.expectedRevision) return "conflict";

      const target = await tx.promptVersion.findUnique({
        where: {
          teamId_name_version: { teamId, name, version: value.version },
        },
      });

      if (!target) return undefined;

      if (current.version === target.version)
        return {
          ...target,
          revision: current.revision,
          updatedAt: current.updatedAt,
        };

      const updated = await tx.promptProduction.update({
        where: { teamId_name: { teamId, name } },
        data: {
          version: target.version,
          revision: current.revision + 1,
          updatedAt: new Date(),
        },
      });

      await tx.promptPromotion.create({
        data: {
          teamId,
          name,
          revision: updated.revision,
          version: target.version,
          previousVersion: current.version,
          changedAt: updated.updatedAt,
        },
      });

      return {
        ...target,
        revision: updated.revision,
        updatedAt: updated.updatedAt,
      };
    });
  },

  listPromotions: async (teamId, name, after) => {
    scope(teamId, name);

    if (after !== undefined) promptVersionSchema.parse(after);

    return vectorTransaction(db, async (tx) => {
      const rows = await tx.promptPromotion.findMany({
        where: {
          teamId,
          name,
          target: { prompt: { team: { active: true } } },
          ...(after ? { revision: { gt: after } } : {}),
        },
        orderBy: { revision: "asc" },
        take: 51,
        select: {
          revision: true,
          version: true,
          previousVersion: true,
          changedAt: true,
        },
      });

      return {
        items: rows.slice(0, 50),
        next: rows.length > 50 ? rows[49]!.revision : null,
      };
    });
  },
});
