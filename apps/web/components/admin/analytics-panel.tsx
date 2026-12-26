"use client";
import { useState } from "react";
import type { AdminApi } from "./api";
import { ActionForm } from "./action-form";

type Summary = {
  traffic: { requests: string; p95Ms: number | null };
  confirmedSpend: { nanorupees: string };
  cache?: {
    stages: {
      stage: string;
      hits: string;
      misses: string;
      bypasses: string;
      unavailable: string;
      hitRate: number | null;
    }[];
    totals: {
      estimatedGrossOutputNanorupees: string | null;
      estimatedHitSamples: string;
      embeddingAttempts: string;
      p95LookupMs: number | null;
    };
  };
};
const inr = (value: string | null | undefined) =>
  value == null ? "—" : `₹${(Number(value) / 1e9).toFixed(4)}`;

export const AnalyticsPanel = ({
  api,
  team,
}: {
  api: AdminApi;
  team: string;
}) => {
  const [result, setResult] = useState<Summary | null>(null);

  return (
    <>
      <ActionForm
        title="Cache and spending"
        label="Refresh last 24 hours"
        submit={async () => {
          setResult(
            (await api(
              `observability/summary?teamId=${team}`,
            )) as unknown as Summary,
          );
        }}
      >
        <p>
          Persisted observations may lag live traffic. Missing values stay
          unknown.
        </p>
      </ActionForm>
      {result ? (
        <>
          <section className="metrics">
            <div>
              <small>Requests</small>
              <strong>{result.traffic.requests}</strong>
            </div>
            <div>
              <small>Confirmed spend</small>
              <strong>{inr(result.confirmedSpend.nanorupees)}</strong>
            </div>
            <div>
              <small>Gross output-cost estimate</small>
              <strong>
                {inr(result.cache?.totals.estimatedGrossOutputNanorupees)}
              </strong>
            </div>
            <div>
              <small>Cache lookup p95</small>
              <strong>
                {result.cache?.totals.p95LookupMs?.toFixed(1) ?? "—"} ms
              </strong>
            </div>
          </section>
          <section className="panel table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Hits</th>
                  <th>Misses</th>
                  <th>Bypasses</th>
                  <th>Unavailable</th>
                  <th>Hit rate</th>
                </tr>
              </thead>
              <tbody>
                {result.cache?.stages.map((row) => (
                  <tr key={row.stage}>
                    <td>{row.stage}</td>
                    <td>{row.hits}</td>
                    <td>{row.misses}</td>
                    <td>{row.bypasses}</td>
                    <td>{row.unavailable}</td>
                    <td>
                      {row.hitRate == null
                        ? "—"
                        : `${(row.hitRate * 100).toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Hit rate = hits ÷ (hits + misses). Estimate uses output bytes ÷ 4
              at configured pricing; excludes input and unknown embedding costs.
              It is not net savings or confirmed spending.
            </p>
            <p>
              {result.cache?.totals.embeddingAttempts ?? "—"} embedding attempts
              · cost unknown. {result.cache?.totals.estimatedHitSamples ?? "—"}{" "}
              estimated hit samples.
            </p>
          </section>
        </>
      ) : (
        <section className="panel">
          <p>Load observations for this team. No analytics are fabricated.</p>
        </section>
      )}
    </>
  );
};
