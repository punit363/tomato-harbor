import { randomBytes } from "node:crypto";

export const adminSessionCookie = "tomato_admin_session";
export const adminSessionSeconds = 30 * 60;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export const createAdminSessions = (clock = Date.now) => {
  const sessions = new Map<
    string,
    { authorization: string; expires: number }
  >();

  const read = (token?: string) => {
    if (!token || !tokenPattern.test(token)) return undefined;

    const session = sessions.get(token);

    if (!session) return undefined;

    if (session.expires <= clock()) {
      sessions.delete(token);
      return undefined;
    }

    return session.authorization;
  };

  const revoke = (token?: string) => {
    if (token) sessions.delete(token);
  };

  const issue = (authorization: string, previous?: string) => {
    revoke(previous);

    const now = clock();

    for (const [token, session] of sessions) {
      if (session.expires <= now) sessions.delete(token);
    }

    if (sessions.size >= 32) return undefined;

    const token = randomBytes(32).toString("base64url");

    sessions.set(token, {
      authorization,
      expires: now + adminSessionSeconds * 1000,
    });

    return token;
  };

  return { read, issue, revoke };
};

// Next route bundles share this store within the single web process.
const server = globalThis as typeof globalThis & {
  tomatoAdminSessions?: ReturnType<typeof createAdminSessions>;
};

export const adminSessions = (server.tomatoAdminSessions ??=
  createAdminSessions());

export const adminOrigin = (request: Request) => {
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

export const adminSessionHeaders = { "cache-control": "no-store" };
