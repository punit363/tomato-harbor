"use client";

import { useEffect, useState } from "react";
import type { EvaluationScoreReport } from "@tomato/contracts";
import type { AdminApi } from "./api";
import { EvaluationResults } from "./evaluation-results";

type Run = {
  id: string;
  promptName: string;
  status: string;
  createdAt: string;
};
type RunPage = { items: Run[]; next: string | null };

export const EvaluationPanel = ({
  api,
  team,
}: {
  api: AdminApi;
  team: string;
}) => {
  const [runs, setRuns] = useState<RunPage | null>(null);
  const [run, setRun] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [listRefresh, setListRefresh] = useState(0);
  const [report, setReport] = useState<{
    id: string;
    value: EvaluationScoreReport;
  } | null>(null);
  const [listError, setListError] = useState(false);
  const [reportError, setReportError] = useState("");
  const [paging, setPaging] = useState(false);
  const path = `teams/${team}/evaluations`;
  const reportId = `${run}:${refresh}`;

  useEffect(() => {
    let ignore = false;

    void api(path)
      .then((value) => {
        if (!ignore) setRuns(value as unknown as RunPage);
      })
      .catch(() => {
        if (!ignore) setListError(true);
      });

    return () => {
      ignore = true;
    };
  }, [api, path, listRefresh]);

  useEffect(() => {
    if (!run) return;

    let ignore = false;

    void api(`${path}/${run}/report`)
      .then((value) => {
        if (!ignore)
          setReport({
            id: reportId,
            value: value as unknown as EvaluationScoreReport,
          });
      })
      .catch(() => {
        if (!ignore) setReportError(reportId);
      });

    return () => {
      ignore = true;
    };
  }, [api, path, run, reportId]);

  const more = async () => {
    if (!runs?.next) return;

    setPaging(true);
    setListError(false);

    try {
      const page = (await api(
        `${path}?after=${encodeURIComponent(runs.next)}`,
      )) as unknown as RunPage;

      setRuns({ items: [...runs.items, ...page.items], next: page.next });
    } catch {
      setListError(true);
    } finally {
      setPaging(false);
    }
  };

  return (
    <>
      <section className="panel">
        <h2>Evaluation runs</h2>
        <div className="filter-row">
          <label>
            Run
            <select
              value={run}
              onChange={(event) => setRun(event.target.value)}
            >
              <option value="">Select a run</option>
              {runs?.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.promptName} ·{" "}
                  {new Date(item.createdAt).toLocaleString()} ·{" "}
                  {item.status.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={paging}
            onClick={() => {
              setListError(false);
              setRun("");
              setListRefresh((value) => value + 1);
            }}
          >
            Refresh runs
          </button>
          {run && (
            <button onClick={() => setRefresh((value) => value + 1)}>
              Refresh report
            </button>
          )}
          {runs?.next && (
            <button disabled={paging} onClick={() => void more()}>
              More runs
            </button>
          )}
        </div>
        {listError ? (
          <p role="alert">Evaluation runs could not be loaded.</p>
        ) : !runs ? (
          <p role="status">Loading runs…</p>
        ) : !runs.items.length ? (
          <p>This team has no evaluation runs yet.</p>
        ) : null}
        {run && reportError === reportId && (
          <p role="alert">
            The report could not be loaded. Refresh to try again.
          </p>
        )}
        {run && report?.id !== reportId && reportError !== reportId && (
          <p role="status">Loading report…</p>
        )}
      </section>
      {run && report?.id === reportId && (
        <EvaluationResults key={run} report={report.value} />
      )}
    </>
  );
};
