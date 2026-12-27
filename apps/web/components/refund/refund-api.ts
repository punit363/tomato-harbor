export type Order = {
  id: string;
  status: string;
  totalPaise: number;
  items: {
    lineId: number;
    title: string;
    quantity: number;
    unitPricePaise: number;
  }[];
  refund: { id: string; amountPaise: number } | null;
};

export type Quote = {
  proposalId: string;
  orderId: string;
  issue: string;
  refundPaise: number;
  lineId?: number;
  quantity?: number;
};

type Confirmation =
  | {
      ok: true;
      data: {
        status: "issued" | "already_refunded";
        refund: { id: string; amountPaise: number };
      };
    }
  | { ok: false; code: string };

export type RefundSession = {
  sessionId: string;
  customerId: string;
  messages: { role: "customer" | "assistant"; text: string }[];
  requestIds: string[];
  tools: { name: string; outcome: string }[];
  quote: Quote | null;
  escalation: { id: string; createdAt: string } | null;
  lastConfirmation: Confirmation | null;
  remainingTurns: number;
};

type Payload = {
  error?: string;
  session?: RefundSession;
  orders?: Order[];
  outcome?: string;
  replayed?: boolean;
};

export const refundApi = async (
  operation: string,
  method = "GET",
  body?: unknown,
) => {
  const response = await fetch("/api/refund/" + operation, {
    method,
    credentials: "same-origin",
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data =
    response.status === 204 ? {} : ((await response.json()) as Payload);

  return { ...data, ok: response.ok, status: response.status };
};

const errors: Record<string, string> = {
  invalid_access_code: "That code does not match this demo customer.",
  sign_in_required: "Your demo session has expired. Sign in again.",
  invalid_message: "Enter a message of up to 4,096 bytes.",
  session_busy:
    "This session is still processing a request. Try again in a moment.",
  quote_changed_or_expired:
    "This quote changed or expired. Ask the assistant to check it again.",
  eligibility_changed:
    "The order changed. Ask the assistant to check eligibility again.",
  gateway_error: "The assistant could not reach the gateway.",
  turn_limit: "This conversation reached its eight-completion limit.",
};

export const refundError = (code?: string) =>
  (code && errors[code]) ||
  "The refund service could not complete the request. Try again.";

export const paise = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    amount / 100,
  );

export const readable = (value: string) => value.replaceAll("_", " ");
