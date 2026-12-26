import type { Request, Response } from "express";

export const watchClientCancellation = (request: Request, reply: Response) => {
  const controller = new AbortController();
  const dispose = () => {
    controller.abort();
    reply.off("close", dispose);
    reply.off("error", dispose);
    reply.off("finish", dispose);
    request.off("aborted", dispose);
  };

  // Install before any asynchronous admission work, including policy/telemetry reads.
  reply.once("close", dispose);
  reply.once("error", dispose);
  reply.once("finish", dispose);
  request.once("aborted", dispose);

  if (request.aborted || reply.destroyed) dispose();

  return { signal: controller.signal, dispose };
};
