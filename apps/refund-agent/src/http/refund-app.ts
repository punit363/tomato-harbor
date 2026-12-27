import express, {
  type ErrorRequestHandler,
  type RequestHandler,
} from "express";
import { z } from "zod";
import type { MockRefundActions } from "@tomato/database";
import type { AgentGateway } from "../agent-protocol.js";
import { orderIdSchema } from "../tools/refund-policy.js";
import {
  confirmRefund,
  listOwnedOrders,
  recordMessage,
} from "./refund-actions.js";
import { refundCookie, refundToken } from "./refund-cookie.js";
import {
  createRefundSessions,
  sessionAgeSeconds,
  sessionView,
  type DemoCustomer,
  type RefundSession,
} from "./refund-sessions.js";

const loginBody = z.strictObject({
  customerId: z.enum(["demo-alex", "demo-sam"]),
  accessCode: z.string().min(1).max(256),
});
const messageBody = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1)
    .refine((value) => Buffer.byteLength(value) <= 4096),
});
const approvalBody = z.strictObject({
  proposalId: z.uuid(),
  orderId: orderIdSchema,
  refundPaise: z.number().int().positive().max(100000000),
});

const handleErrors: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const status =
    typeof error === "object" && error !== null && "status" in error
      ? error.status
      : undefined;

  if (status === 400 || status === 413) {
    res
      .status(status)
      .json({ error: status === 400 ? "invalid_body" : "body_too_large" });
    return;
  }

  res.status(503).json({ error: "refund_service_unavailable" });
};

type SessionHandler = (
  session: RefundSession,
  ...rest: Parameters<RequestHandler>
) => Promise<unknown> | unknown;

export const createRefundApp = ({
  gateway,
  actions,
  listOrderIds,
  publicOrigin,
  codes,
  clock,
}: {
  gateway: AgentGateway;
  actions: MockRefundActions;
  listOrderIds: (customerId: string) => Promise<string[]>;
  publicOrigin: string;
  codes: Record<DemoCustomer, string>;
  clock?: () => Date;
}): ReturnType<typeof express> => {
  const app = express();
  const sessions = createRefundSessions({ gateway, actions, codes, clock });
  const secure = publicOrigin.startsWith("https:");
  const router = express.Router();

  const withSession =
    (handler: SessionHandler, exclusive = false): RequestHandler =>
    async (req, res, next) => {
      const session = sessions.read(refundToken(req.headers.cookie));

      if (!session) return res.status(401).json({ error: "sign_in_required" });

      if (!exclusive) return handler(session, req, res, next);

      if (session.busy) return res.status(409).json({ error: "session_busy" });

      session.busy = true;

      try {
        await handler(session, req, res, next);
      } finally {
        session.busy = false;
      }
    };

  app.disable("x-powered-by");
  app.disable("etag");
  app.get("/healthz", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/refund", router);
  router.use((req, res, next) => {
    res.setHeader("cache-control", "no-store");

    if (req.method !== "GET" && req.headers.origin !== publicOrigin) {
      return res.status(403).json({ error: "origin_not_allowed" });
    }

    next();
  });
  router.use(express.json({ limit: "8kb" }));
  router.post("/session", (req, res) => {
    const body = loginBody.safeParse(req.body);

    if (!body.success) return res.status(400).json({ error: "invalid_login" });

    const result = sessions.login(
      body.data.customerId,
      body.data.accessCode,
      refundToken(req.headers.cookie),
    );

    if (result.status === "unauthorized")
      return res.status(401).json({ error: "invalid_access_code" });

    if (result.status === "busy")
      return res.status(409).json({ error: "session_busy" });

    if (result.status === "capacity")
      return res.status(503).json({ error: "session_capacity" });

    res.setHeader(
      "set-cookie",
      refundCookie(result.token, sessionAgeSeconds, secure),
    );
    return res.status(201).json({ session: sessionView(result.session) });
  });
  router.get(
    "/session",
    withSession((session, _req, res) =>
      res.json({ session: sessionView(session) }),
    ),
  );
  router.delete(
    "/session",
    withSession((_session, req, res) => {
      sessions.logout(refundToken(req.headers.cookie));
      res.setHeader("set-cookie", refundCookie("", 0, secure));
      return res.status(204).end();
    }, true),
  );
  router.get(
    "/orders",
    withSession(async (session, _req, res) => {
      const orders = await listOwnedOrders(actions, listOrderIds, session);

      return res.json({ orders });
    }),
  );
  router.post(
    "/messages",
    withSession(async (session, req, res) => {
      const body = messageBody.safeParse(req.body);

      if (!body.success)
        return res.status(400).json({ error: "invalid_message" });

      const abort = new AbortController();
      const cancel = () => {
        if (!res.writableFinished) abort.abort();
      };

      res.once("close", cancel);

      try {
        const state = await recordMessage(
          session,
          body.data.message,
          abort.signal,
        );

        if (!res.destroyed) return res.json(state);
      } finally {
        res.off("close", cancel);
      }
    }, true),
  );
  router.post(
    "/confirm",
    withSession(async (session, req, res) => {
      const approval = approvalBody.safeParse(req.body);

      if (!approval.success)
        return res.status(400).json({ error: "invalid_confirmation" });

      const response = await confirmRefund(session, approval.data, actions);

      if (!response)
        return res.status(409).json({
          error: "quote_changed_or_expired",
          session: sessionView(session),
        });

      return res.json({ ...response, session: sessionView(session) });
    }, true),
  );
  router.use((_req, res) =>
    res.status(404).json({ error: "refund_route_not_found" }),
  );
  app.use(handleErrors);

  return app;
};
