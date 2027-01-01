"use client";

import { useState, type FormEvent } from "react";

export const adminSessionRequest = (
  method: "GET" | "POST" | "DELETE",
  key?: string,
  signal?: AbortSignal,
) =>
  fetch("/api/admin/session", {
    method,
    headers: key === undefined ? undefined : { authorization: `Bearer ${key}` },
    signal,
    cache: "no-store",
  });

export const AdminSignIn = ({ onSignIn }: { onSignIn: () => void }) => {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (busy) return;

    setBusy(true);
    setError("");

    try {
      const response = await adminSessionRequest("POST", draft.trim());

      if (!response.ok) {
        setError(
          response.status === 401
            ? "The administrator key was rejected."
            : "Could not sign in. Try again.",
        );
        return;
      }

      setDraft("");
      onSignIn();
    } catch {
      setError("Could not sign in. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel connect">
      <h1>Operator sign-in</h1>
      <p>Enter your administrator key to start a 30-minute session.</p>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Administrator key
          <input
            type="password"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            minLength={32}
            maxLength={4096}
            autoComplete="current-password"
            required
          />
        </label>
        <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
};
