import {
  compilePrompt,
  promptNameSchema,
  promptVersionSchema,
  promptVersionInputSchema,
} from "@tomato/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import { vectorTransaction } from "../vectors/vector.persistence.js";
import type { PromptTemplateStore } from "./prompt-template.store.js";

const scope = (teamId: string, name: string) => {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(teamId))
    throw new Error("Invalid prompt scope");

  promptNameSchema.parse(name);
};

export const createPromptVersionOperations = (
  db: PrismaClient,
): Required<
  Pick<PromptTemplateStore, "addVersion" | "getVersion" | "listVersions">
> => ({
  addVersion: async (teamId, name, expectedLatestVersion, template) => {
    scope(teamId, name);

    const value = promptVersionInputSchema.parse({
      expectedLatestVersion,
      template,
    });

    compilePrompt(value.template);

    return vectorTransaction(db, async (tx) => {
      const teams = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM teams WHERE id = ${teamId}::uuid AND active FOR SHARE`;

      if (!teams.length) return undefined;

      const prompts = await tx.$queryRaw<
        { name: string }[]
      >`SELECT name FROM prompt_templates WHERE team_id = ${teamId}::uuid AND name = ${name} FOR UPDATE`;

      if (!prompts.length) return undefined;

      const latest = await tx.promptVersion.findFirst({
        where: { teamId, name },
        orderBy: { version: "desc" },
        select: { version: true },
      });

      if (latest?.version !== value.expectedLatestVersion) return "conflict";

      return tx.promptVersion.create({
        data: {
          teamId,
          name,
          version: latest.version + 1,
          template: value.template,
        },
      });
    });
  },
  getVersion: async (teamId, name, version) => {
    scope(teamId, name);
    promptVersionSchema.parse(version);

    return vectorTransaction(
      db,
      async (tx) =>
        (await tx.promptVersion.findFirst({
          where: { teamId, name, version, prompt: { team: { active: true } } },
        })) ?? undefined,
    );
  },
  listVersions: async (teamId, name, after) => {
    scope(teamId, name);

    if (after !== undefined) promptVersionSchema.parse(after);

    return vectorTransaction(db, async (tx) => {
      const rows = await tx.promptVersion.findMany({
        where: {
          teamId,
          name,
          prompt: { team: { active: true } },
          ...(after ? { version: { gt: after } } : {}),
        },
        orderBy: { version: "asc" },
        take: 51,
        select: { version: true, createdAt: true },
      });

      return {
        items: rows.slice(0, 50),
        next: rows.length > 50 ? rows[49]!.version : null,
      };
    });
  },
});
