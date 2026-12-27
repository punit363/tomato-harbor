"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { AdminApi } from "../api";
import { ExperimentResults, providerLabel } from "./experiment-results";
import type { Directory, ExperimentReport, Mode } from "./types";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Outcome =
  | { query: string; report: ExperimentReport }
  | { query: string; error: string };

export const ExperimentsPanel = ({
  api,
  team,
}: {
  api: AdminApi;
  team: string;
}) => {
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const [mode, setMode] = useState<Mode>("ab");
  const [manual, setManual] = useState<string | null>(null);
  const [hours, setHours] = useState(24);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [submitted, setSubmitted] = useState<{
    query: string;
    mode: Mode;
    signature: string;
  } | null>(null);

  const selected = directory?.[mode];
  const inputId = manual ?? selected?.id ?? "";
  const id = inputId.trim().toLowerCase();
  const signature = `${mode}:${id}:${hours}`;
  const report =
    submitted?.signature === signature && outcome?.query === submitted?.query
      ? outcome
      : null;
  const loading = submitted?.signature === signature && !report;

  useEffect(() => {
    let active = true;

    void api(`experiments?${new URLSearchParams({ teamId: team })}`)
      .then((data) => {
        if (active) setDirectory(data as unknown as Directory);
      })
      .catch(() => {
        if (active) setDirectoryFailed(true);
      });

    return () => {
      active = false;
    };
  }, [api, team]);

  useEffect(() => {
    if (!submitted) return;

    let active = true;

    void api(`experiments/${submitted.mode}?${submitted.query}`)
      .then((data) => {
        if (!active) return;

        setOutcome({
          query: submitted.query,
          report: { ...data, mode: submitted.mode } as ExperimentReport,
        });
      })
      .catch(() => {
        if (!active) return;

        setOutcome({
          query: submitted.query,
          error:
            "The experiment report could not be loaded. Check your administrator key and try again.",
        });
      });

    return () => {
      active = false;
    };
  }, [api, submitted]);

  const load = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!uuid.test(id)) return;

    const to = new Date();
    const from = new Date(to.getTime() - hours * 3_600_000);
    const params = new URLSearchParams({
      teamId: team,
      experimentId: id,
      from: from.toISOString(),
      to: to.toISOString(),
    });

    setOutcome(null);
    setSubmitted({ query: params.toString(), mode, signature });
  };

  return (
    <>
      <section className="panel">
        <h2>Compare model behavior</h2>
        <form className="filter-row experiment-filters" onSubmit={load}>
          <label>
            Report
            <select
              aria-label="Report"
              value={mode}
              onChange={(event) => {
                setMode(event.target.value === "shadow" ? "shadow" : "ab");
                setManual(null);
              }}
            >
              <option value="ab">A/B routing</option>
              <option value="shadow">Shadow traffic</option>
            </select>
          </label>
          <label className="experiment-id">
            Experiment UUID
            <input
              value={inputId}
              onChange={(event) => setManual(event.target.value)}
              placeholder="Current or historical experiment UUID"
              autoComplete="off"
              required
            />
          </label>
          <label>
            Window
            <select
              aria-label="Time window"
              value={hours}
              onChange={(event) => setHours(Number(event.target.value))}
            >
              <option value={1}>Last hour</option>
              <option value={24}>Last 24 hours</option>
              <option value={168}>Last 7 days</option>
            </select>
          </label>
          <button type="submit" disabled={!uuid.test(id) || loading}>
            Load report
          </button>
        </form>
        {mode === "ab" && directory?.ab?.id === id && (
          <small>
            Configured split · {providerLabel(directory.ab.a)}{" "}
            {100 - directory.ab.variantBPercent}% ·{" "}
            {providerLabel(directory.ab.b)} {directory.ab.variantBPercent}%
          </small>
        )}
        {mode === "shadow" && directory?.shadow?.id === id && (
          <small>
            Configured candidate · {providerLabel(directory.shadow.provider)} ·{" "}
            {directory.shadow.samplePercent}% sample
          </small>
        )}
        {!selected && directory && (
          <small>
            No current configuration for this report. Enter an earlier
            experiment UUID to query its history.
          </small>
        )}
        {directoryFailed && (
          <small>
            Current settings could not be loaded. You can still search by
            experiment UUID.
          </small>
        )}
        {loading && <p role="status">Loading report…</p>}
        {report && "error" in report && <p role="alert">{report.error}</p>}
      </section>
      {report && "report" in report && (
        <ExperimentResults report={report.report} />
      )}
    </>
  );
};
