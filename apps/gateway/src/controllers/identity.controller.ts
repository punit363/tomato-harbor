import type { RequestHandler } from "express";

export const showIdentity: RequestHandler = (request, reply) =>
  reply.json(request.identity);
