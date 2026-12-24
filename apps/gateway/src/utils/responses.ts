import type { Response } from "express";

export const authenticationFailure = (
  reply: Response,
  status: number,
  code: string,
) => {
  reply.header("cache-control", "no-store");
  if (status === 401) reply.header("www-authenticate", 'Bearer realm="tomato"');

  return reply.status(status).json({
    error: {
      message:
        status === 401
          ? "Invalid API key"
          : status === 503
            ? "Authentication service unavailable"
            : "Resource not found",
      type:
        status === 401
          ? "authentication_error"
          : status === 503
            ? "server_error"
            : "invalid_request_error",
      code,
      param: null,
    },
  });
};
