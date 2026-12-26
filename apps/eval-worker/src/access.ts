import { createHash, randomBytes } from "node:crypto";

export const createEvaluationAccess = () => {
  const apiKey = `tm_${randomBytes(32).toString("base64url")}`;

  return {
    apiKey,
    material: {
      digest: createHash("sha256").update(apiKey).digest("hex"),
      prefix: apiKey.slice(0, 11),
      name: "Temporary evaluation worker",
      rpm: 30,
    },
  };
};
