"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  paise,
  readable,
  refundApi,
  refundError,
  type Order,
  type RefundSession,
} from "./refund-api";
import { RefundActivity, RefundOrderList } from "./refund-details";
import styles from "./refund.module.css";

export const RefundDesk = () => {
  const [session, setSession] = useState<RefundSession>();
  const [orders, setOrders] = useState<Order[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [customerId, setCustomerId] = useState("demo-alex");
  const [accessCode, setAccessCode] = useState("");
  const [message, setMessage] = useState("");
  const composer = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let ignore = false;

    void (async () => {
      const current = await refundApi("session");

      if (ignore) return;

      if (current.ok && current.session) {
        setSession(current.session);

        const list = await refundApi("orders");

        if (ignore) return;

        if (list.ok) setOrders(list.orders ?? []);
        else setError(refundError(list.error));
      } else if (current.status !== 401) {
        setError(refundError(current.error));
      }
    })()
      .catch(() => {
        if (!ignore) setError(refundError());
      })
      .finally(() => {
        if (!ignore) setBusy(false);
      });

    return () => {
      ignore = true;
    };
  }, []);

  const refreshOrders = async () => {
    const response = await refundApi("orders");

    if (!response.ok) {
      setError(refundError(response.error));
      return;
    }

    setOrders(response.orders ?? []);
  };

  const operate = async (operation: string, method: string, body?: unknown) => {
    setBusy(true);
    setError("");

    try {
      const result = await refundApi(operation, method, body);

      if (result.session) setSession(result.session);

      if (!result.ok) {
        setError(refundError(result.error));

        if (
          result.status === 401 &&
          !(operation === "session" && method === "POST")
        ) {
          setSession(undefined);
          setOrders([]);
        }

        return;
      }

      if (operation === "session" && method === "DELETE") {
        setSession(undefined);
        setOrders([]);
        setMessage("");
        return;
      }

      if (operation === "session") {
        setAccessCode("");
        await refreshOrders();
      }

      if (operation === "messages") {
        setMessage("");

        if (result.outcome && result.outcome !== "answered")
          setError(refundError(result.outcome));
      }

      if (operation === "confirm") await refreshOrders();
    } catch {
      setError(refundError());
    } finally {
      setBusy(false);
    }
  };

  const submitLogin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void operate("session", "POST", { customerId, accessCode });
  };

  const submitMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (message.trim()) void operate("messages", "POST", { message });
  };

  const quote = session?.quote;

  return (
    <main className={styles.desk}>
      <header className={styles.header}>
        <div>
          <Link className={styles.brand} href="/">
            Tomato
          </Link>
          <h1>Refund support</h1>
          <p>Try a refund with your demo orders.</p>
        </div>
        {session && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void operate("session", "DELETE")}
          >
            Sign out
          </button>
        )}
      </header>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {session ? (
        <div className={styles.layout}>
          <section className={styles.panel} aria-label="Refund conversation">
            <div className={styles.conversationHeading}>
              <h2>Conversation</h2>
              <span>{session.customerId}</span>
            </div>
            <div className={styles.chat} aria-live="polite">
              {session.messages.length === 0 && (
                <p>Describe what happened with an order.</p>
              )}
              {session.messages.map((entry, index) => (
                <div
                  className={
                    entry.role === "customer"
                      ? styles.customer
                      : styles.assistant
                  }
                  key={index}
                >
                  <strong>
                    {entry.role === "customer" ? "You" : "Tomato support"}
                  </strong>
                  <p>{entry.text}</p>
                </div>
              ))}
              {busy && <p role="status">Working…</p>}
            </div>
            {quote && (
              <section className={styles.quote} aria-label="Refund quote">
                <h3>Confirm a simulated refund</h3>
                <p>
                  <strong>{paise(quote.refundPaise)}</strong> for{" "}
                  {quote.orderId} · {readable(quote.issue)}
                </p>
                {quote.quantity !== undefined && (
                  <p>
                    Line {quote.lineId} · {quote.quantity} missing
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void operate("confirm", "POST", {
                      proposalId: quote.proposalId,
                      orderId: quote.orderId,
                      refundPaise: quote.refundPaise,
                    })
                  }
                >
                  Confirm simulated refund
                </button>
              </section>
            )}
            <RefundActivity session={session} />
            <form className={styles.composer} onSubmit={submitMessage}>
              <label>
                Your message
                <textarea
                  ref={composer}
                  rows={3}
                  maxLength={4096}
                  value={message}
                  disabled={busy || session.remainingTurns === 0}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </label>
              <button
                type="submit"
                disabled={
                  busy || session.remainingTurns === 0 || !message.trim()
                }
              >
                Send
              </button>
            </form>
            {session.remainingTurns === 0 && (
              <p>The conversation reached its eight-completion limit.</p>
            )}
          </section>
          <RefundOrderList
            orders={orders}
            select={(id) => {
              setMessage((text) => (text ? text + " " + id : id));
              composer.current?.focus();
            }}
          />
        </div>
      ) : (
        <form
          className={`${styles.panel} ${styles.signIn}`}
          onSubmit={submitLogin}
        >
          <h2>Sign in to the demo</h2>
          <label>
            Demo customer
            <select
              value={customerId}
              disabled={busy}
              onChange={(event) => setCustomerId(event.target.value)}
            >
              <option value="demo-alex">Alex · demo-alex</option>
              <option value="demo-sam">Sam · demo-sam</option>
            </select>
          </label>
          <label>
            Access code
            <input
              type="password"
              autoComplete="off"
              value={accessCode}
              disabled={busy}
              required
              onChange={(event) => setAccessCode(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy}>
            Sign in
          </button>
        </form>
      )}
    </main>
  );
};
