import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

export const requestContext: RequestHandler = (request, reply, next) => {
  request.requestId = randomUUID();
  request.identity = null;
  reply.setHeader("x-request-id", request.requestId);

  next();
};
