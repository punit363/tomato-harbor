"use client";
import { useState, type ReactNode, type FormEvent } from "react";

export const ActionForm = ({
  title,
  children,
  submit,
  label = "Save changes",
  successMessage = "Saved successfully.",
  confirm,
}: {
  title: string;
  children: ReactNode;
  submit: (data: FormData) => Promise<void>;
  label?: string;
  successMessage?: string;
  confirm?: string;
}) => {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const run = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (confirm && !window.confirm(confirm)) return;

    const data = new FormData(event.currentTarget);

    setBusy(true);
    setMessage("");

    try {
      await submit(data);
      setMessage(successMessage);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2>{title}</h2>
      <form onSubmit={run}>
        <fieldset disabled={busy}>
          {children}
          <button type="submit">{busy ? "Working…" : label}</button>
        </fieldset>
        <p role="status">{message}</p>
      </form>
    </section>
  );
};

export const Field = ({
  name,
  label,
  value = "",
  type = "text",
  min,
  max,
  step,
}: {
  name: string;
  label: string;
  value?: string | number;
  type?: string;
  min?: number;
  max?: number;
  step?: string;
}) => (
  <label>
    {label}
    <input
      name={name}
      type={type}
      defaultValue={value}
      min={min}
      max={max}
      step={step}
      required
    />
  </label>
);
