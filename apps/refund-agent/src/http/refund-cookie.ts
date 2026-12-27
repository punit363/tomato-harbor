const cookieName = "tomato_refund";

export const refundToken = (header: string | undefined) => {
  const prefix = cookieName + "=";
  const matches = header
    ?.split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(prefix));

  if (matches?.length !== 1) return undefined;

  const token = matches[0]!.slice(prefix.length);

  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
};

export const refundCookie = (token: string, maxAge: number, secure: boolean) =>
  `${cookieName}=${token}; Path=/api/refund; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
