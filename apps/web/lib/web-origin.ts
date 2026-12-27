export const resolveWebOrigin = (request: Request) => {
  try {
    const configured = process.env.TOMATO_PUBLIC_ORIGIN;
    const origin = new URL(configured ?? request.url);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
      origin.hostname,
    );

    if (configured && origin.origin !== configured) return undefined;
    if (configured && origin.protocol === "https:") return origin;
    if (loopback && origin.protocol === "http:") return origin;
  } catch {
    return undefined;
  }
};
