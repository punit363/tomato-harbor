const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);

export const parseComparisonOrigin = (value: string): URL | undefined => {
  try {
    const url = new URL(value);
    const trustedTransport =
      url.protocol === "https:" ||
      (url.protocol === "http:" && loopback.has(url.hostname));

    if (
      trustedTransport &&
      url.pathname === "/" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
      return url;
  } catch {
    // Return the same validation result for malformed and unsafe origins.
  }
};
