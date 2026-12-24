import { createHash, randomBytes } from "node:crypto";

export const digestKey = (key: string) => {
  return createHash("sha256").update(key).digest("hex");
};

export const generateKey = () => {
  const apiKey = `tm_${randomBytes(32).toString("base64url")}`;

  return { apiKey, digest: digestKey(apiKey), prefix: apiKey.slice(0, 11) };
};
