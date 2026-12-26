import {
  compilePrompt,
  promptNameSchema,
  promptTemplateInputSchema,
} from "@tomato/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import { vectorTransaction } from "../vectors/vector.persistence.js";

export interface StoredPrompt {
  teamId: string;
  name: string;
  template: string;
  createdAt: Date;
}
export interface PromptTemplateStore {
  create: (
    teamId: string,
    input: { name: string; template: string },
  ) => Promise<StoredPrompt | "conflict" | undefined>;
  get: (teamId: string, name: string) => Promise<StoredPrompt | undefined>;
  list: (
    teamId: string,
    after?: string,
  ) => Promise<{
    items: { name: string; createdAt: Date }[];
    next: string | null;
  }>;
}

const teamScope = (id: string) => {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
    throw new Error("Invalid prompt scope");
};

export const createPromptTemplateStore = (
  db: PrismaClient,
): PromptTemplateStore => ({
  create: async (teamId, input) => {
    teamScope(teamId);

    const value = promptTemplateInputSchema.parse(input);

    compilePrompt(value.template);

    return vectorTransaction(db, async (tx) => {
      const team = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active FOR SHARE`;

      if (!team.length) return undefined;

      await tx.$executeRaw`INSERT INTO prompt_templates(team_id,name,template) VALUES (${teamId}::uuid, ${value.name}, ${value.template}) ON CONFLICT (team_id,name) DO NOTHING`;

      const saved = await tx.promptTemplate.findUniqueOrThrow({
        where: { teamId_name: { teamId, name: value.name } },
      });

      return saved.template === value.template ? saved : "conflict";
    });
  },
  get: async (teamId, name) => {
    teamScope(teamId);
    promptNameSchema.parse(name);

    return vectorTransaction(
      db,
      async (tx) =>
        (await tx.promptTemplate.findFirst({
          where: { teamId, name, team: { active: true } },
        })) ?? undefined,
    );
  },
  list: async (teamId, after) => {
    teamScope(teamId);

    if (after !== undefined) promptNameSchema.parse(after);

    return vectorTransaction(db, async (tx) => {
      const rows = await tx.promptTemplate.findMany({
        where: {
          teamId,
          team: { active: true },
          ...(after ? { name: { gt: after } } : {}),
        },
        orderBy: { name: "asc" },
        take: 51,
        select: { name: true, createdAt: true },
      });

      return {
        items: rows.slice(0, 50),
        next: rows.length > 50 ? rows[49]!.name : null,
      };
    });
  },
});
