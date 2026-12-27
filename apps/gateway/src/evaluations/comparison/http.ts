import { parseComparisonOrigin } from "./origin.js";

export type ComparisonTransport = (
  url: URL,
  init: RequestInit,
) => Promise<Response>;

export const comparisonHttp = (
  origin: string,
  transport: ComparisonTransport = fetch,
) => {
  const base = parseComparisonOrigin(origin);

  if (!base) throw new Error("Invalid comparison API origin");

  return async (
    path: string,
    token: string,
    method = "GET",
    payload?: unknown,
  ): Promise<unknown> => {
    const url = new URL(path, base);

    if (url.origin !== base.origin || !path.startsWith("/"))
      throw new Error("Invalid comparison API path");

    try {
      const response = await transport(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "cache-control": "no-store",
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });

      if (!response.ok) {
        await response.body?.cancel();
        throw new Error();
      }

      const reader = response.body?.getReader();

      if (!reader) throw new Error();

      const chunks: Uint8Array[] = [];
      let length = 0;

      try {
        for (;;) {
          const next = await reader.read();

          if (next.done) break;

          length += next.value.byteLength;

          if (length > 1_048_576) throw new Error();

          chunks.push(next.value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }

      const body = new Uint8Array(length);
      let offset = 0;

      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.length;
      }

      return JSON.parse(new TextDecoder().decode(body)) as unknown;
    } catch {
      throw new Error(
        "Comparison API operation failed; inspect the saved receipt before retrying",
      );
    }
  };
};
