import type { RequestHandler, Response } from "express";
import { z } from "zod";
import { topicPolicySchema } from "@tomato/contracts";
import { TopicPolicyError, type TopicPolicyStore } from "@tomato/database";

const writeSchema = z
  .strictObject({
    expectedRevision: z.number().int().min(0).max(2147483646),
    topics: topicPolicySchema.shape.topics,
  })
  .refine(
    (input) =>
      topicPolicySchema.safeParse({ schemaVersion: 1, topics: input.topics })
        .success,
  );

const fail = (reply: Response, status: number, code: string) => {
  reply.status(status).json({
    error: {
      message:
        status >= 500
          ? "Topic policy storage is unavailable."
          : "Topic policy could not be processed.",
      type: status >= 500 ? "server_error" : "invalid_request_error",
      code,
      param: null,
    },
  });
};

export const topicPolicyController =
  (operation: "get" | "configure", store?: TopicPolicyStore): RequestHandler =>
  async (request, reply) => {
    reply.header("cache-control", "no-store");

    const teamId = z.uuid().safeParse(request.params.teamId);
    const body =
      operation === "configure"
        ? writeSchema.safeParse(request.body)
        : undefined;

    if (
      !teamId.success ||
      (body && !body.success) ||
      Object.keys(request.query).length
    ) {
      fail(reply, 400, "invalid_topic_policy");

      return;
    }

    if (!store) {
      fail(reply, 503, "topics_unavailable");

      return;
    }

    try {
      const result = body?.success
        ? await store.configure(
            teamId.data.toLowerCase(),
            body.data.expectedRevision,
            body.data.topics,
          )
        : await store.get(teamId.data.toLowerCase());

      if (!result) {
        fail(reply, 404, "topics_team_not_found");

        return;
      }

      reply.json({ ...result, inference_enforced: true });
    } catch (error) {
      if (error instanceof TopicPolicyError)
        fail(
          reply,
          error.code === "topics_revision_conflict" ? 409 : 400,
          error.code,
        );
      else fail(reply, 503, "topics_unavailable");
    }
  };
