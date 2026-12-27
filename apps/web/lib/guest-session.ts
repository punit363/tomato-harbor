import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const guestCookie = "tomato_guest";
export const guestLifetimeSeconds = 15 * 60;

export const createGuestSessions = (key: Buffer, clock = Date.now) => {
  const sign = (expiry: string) =>
    createHmac("sha256", key)
      .update(`tomato-demo:${expiry}`)
      .digest("base64url");

  const issue = () => {
    const expiry = String(Math.floor(clock() / 1000) + guestLifetimeSeconds);

    return `${expiry}.${sign(expiry)}`;
  };

  const read = (token?: string) => {
    const [, expiry, signature] =
      /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token ?? "") ?? [];

    if (!expiry || !signature) return undefined;

    const expiresAt = Number(expiry) * 1000;
    const remainingMs = expiresAt - clock();

    if (remainingMs <= 0) return undefined;

    return timingSafeEqual(Buffer.from(signature), Buffer.from(sign(expiry)))
      ? { expiresAt, remainingMs }
      : undefined;
  };

  return { issue, read };
};

// The route and page share the signing key within the single web process.
const server = globalThis as typeof globalThis & {
  tomatoGuestSigningKey?: Buffer;
};

export const guestSessions = createGuestSessions(
  (server.tomatoGuestSigningKey ??= randomBytes(32)),
);
