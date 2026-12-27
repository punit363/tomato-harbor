import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { MockRefundActions } from "@tomato/database";
import type { AgentGateway, AgentToolResult } from "../agent-protocol.js";
import { createRefundConversation } from "../refund-agent.loop.js";
import { refundInstructions } from "../refund-instructions.js";
import { createRefundTools } from "../tools/refund-tools.js";

export const sessionAgeSeconds = 30 * 60;
export type DemoCustomer = "demo-alex" | "demo-sam";
export type Confirmation = {
  proposalId: string;
  orderId: string;
  refundPaise: number;
};
type Receipt = { submitted: Confirmation; result?: AgentToolResult };

const digest = (value: string) => createHash("sha256").update(value).digest();

const newSession = (
  customerId: DemoCustomer,
  gateway: AgentGateway,
  actions: MockRefundActions,
  clock: () => Date,
) => {
  const id = randomUUID();
  const refund = createRefundTools({
    customerId,
    actions,
    sessionId: id,
    clock,
  });
  const conversation = createRefundConversation({
    gateway,
    tools: refund.tools,
    instructions: refundInstructions,
    sessionId: id,
  });

  return {
    id,
    customerId,
    refund,
    conversation,
    busy: false,
    expiresAt: clock().getTime() + sessionAgeSeconds * 1000,
    messages: [] as { role: "customer" | "assistant"; text: string }[],
    requestIds: [] as string[],
    tools: [] as { name: string; outcome: string }[],
    receipts: new Map<string, Receipt>(),
  };
};

export type RefundSession = ReturnType<typeof newSession>;

export const sameConfirmation = (
  submitted: Confirmation,
  quote: Confirmation,
) =>
  submitted.proposalId === quote.proposalId &&
  submitted.orderId === quote.orderId &&
  submitted.refundPaise === quote.refundPaise;

export const sessionView = (session: RefundSession) => ({
  sessionId: session.id,
  customerId: session.customerId,
  messages: session.messages,
  requestIds: session.requestIds,
  tools: session.tools,
  quote: session.refund.pendingQuote(),
  escalation: session.refund.lastEscalation(),
  lastConfirmation:
    Array.from(session.receipts.values()).at(-1)?.result ?? null,
  remainingTurns: session.conversation.remainingTurns(),
});

export const createRefundSessions = ({
  gateway,
  actions,
  codes,
  clock = () => new Date(),
  capacity = 200,
}: {
  gateway: AgentGateway;
  actions: MockRefundActions;
  codes: Record<DemoCustomer, string>;
  clock?: () => Date;
  capacity?: number;
}) => {
  const sessions = new Map<string, RefundSession>();
  const credentials = {
    "demo-alex": digest(codes["demo-alex"]),
    "demo-sam": digest(codes["demo-sam"]),
  };

  const read = (token: string | undefined) => {
    if (!token) return undefined;

    const key = digest(token).toString("hex");
    const session = sessions.get(key);

    if (session && session.expiresAt <= clock().getTime()) {
      if (!session.busy) sessions.delete(key);

      return undefined;
    }

    return session;
  };

  const login = (
    customerId: DemoCustomer,
    accessCode: string,
    previous?: string,
  ) => {
    if (!timingSafeEqual(digest(accessCode), credentials[customerId]))
      return { status: "unauthorized" as const };

    const current = read(previous);

    if (current?.busy) return { status: "busy" as const };

    const now = clock().getTime();

    for (const [key, session] of sessions) {
      if (!session.busy && session.expiresAt <= now) sessions.delete(key);
    }

    if (previous && current) sessions.delete(digest(previous).toString("hex"));

    if (sessions.size >= capacity) return { status: "capacity" as const };

    const token = randomBytes(32).toString("base64url");
    const session = newSession(customerId, gateway, actions, clock);

    sessions.set(digest(token).toString("hex"), session);

    return { status: "ready" as const, token, session };
  };

  const logout = (token: string | undefined) => {
    if (!token) return;

    sessions.delete(digest(token).toString("hex"));
  };

  return { login, read, logout };
};
