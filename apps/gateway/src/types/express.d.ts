import type { Identity } from "@tomato/database";

declare module "express-serve-static-core" {
  interface Request {
    identity: Identity | null;
    requestId: string;
  }
}
