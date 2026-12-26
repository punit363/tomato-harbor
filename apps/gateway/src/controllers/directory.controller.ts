import { z } from "zod";
import type { RequestHandler } from "express";
import type { DirectoryStore } from "@tomato/database";

export const directoryController =
  (kind: "teams" | "keys", store?: DirectoryStore): RequestHandler =>
  async (request, reply) => {
    const query = z
      .strictObject({ after: z.uuid().optional() })
      .safeParse(request.query);
    const team =
      kind === "keys" ? z.uuid().safeParse(request.params.teamId) : undefined;

    if (!query.success || (team && !team.success)) {
      reply.status(400).json({ error: { code: "invalid_directory_query" } });
      return;
    }

    try {
      if (!store) throw new Error();

      const result =
        kind === "teams"
          ? await store.teams(query.data.after)
          : await store.keys(team!.data!, query.data.after);

      reply.header("cache-control", "no-store").json(result);
    } catch {
      reply.status(503).json({ error: { code: "directory_unavailable" } });
    }
  };
