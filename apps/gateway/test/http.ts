import { createServer, request as send } from "node:http";
import type { Express } from "express";

// A single HTTP service with an injected fake store; no external dependencies.
export const createHttpClient = (app: Express) => {
  const server = createServer(app);
  const listening = new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (!address || typeof address === "string")
        reject(new Error("No test address"));
      else resolve(address.port);
    });
  });

  return {
    baseURL: async () => `http://127.0.0.1:${await listening}`,
    request: async (
      input:
        | string
        | {
            url: string;
            method?: string;
            headers?: Record<string, string>;
            payload?: unknown;
            rawBody?: string;
          },
    ) => {
      const options = typeof input === "string" ? { url: input } : input;
      const port = await listening;
      const body =
        options.rawBody ??
        (options.payload === undefined
          ? undefined
          : JSON.stringify(options.payload));

      return new Promise<{
        statusCode: number;
        headers: import("node:http").IncomingHttpHeaders;
        body: string;
        json: () => ReturnType<typeof JSON.parse>;
      }>((resolve, reject) => {
        const req = send(
          {
            hostname: "127.0.0.1",
            port,
            path: options.url,
            method: options.method ?? "GET",
            headers: {
              ...(body === undefined
                ? {}
                : {
                    "content-type": "application/json",
                    "content-length": String(Buffer.byteLength(body)),
                  }),
              ...options.headers,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];

            res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));

            res.on("error", reject);
            res.on("end", () => {
              const text = Buffer.concat(chunks).toString();

              resolve({
                statusCode: res.statusCode ?? 0,
                headers: res.headers,
                body: text,
                json: () => JSON.parse(text),
              });
            });
          },
        );

        req.on("error", reject);
        req.end(body);
      });
    },
    close: async () => {
      await listening;
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
};
