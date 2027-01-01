import { asInr, asMilliseconds, asPercent } from "./metric-format";

type Spend = { settlements: string; tokens: string; nanorupees: string };

export type Summary = {
  window: { from: string; to: string };
  traffic: {
    requests: string;
    successes: string;
    errors: string;
    cancellations: string;
    latencySamples: string;
    errorRate: number | null;
    p50Ms: number | null;
    p95Ms: number | null;
    fallbackAttempts?: string;
    routingSamples?: string;
    fallbackRate?: number | null;
  };
  confirmedSpend: Spend;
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

export const AnalyticsOverview = ({ summary }: { summary: Summary }) => {
  const { traffic, cache } = summary;
  const metrics = [
    {
      label: "Requests",
      value: traffic.requests,
      detail: `${traffic.successes} successful · ${traffic.errors} ${traffic.errors === "1" ? "error" : "errors"} · ${traffic.cancellations} cancelled`,
    },
    {
      label: "Error rate",
      value: asPercent(traffic.errorRate),
      detail: "Of persisted terminal requests",
    },
    {
      label: "Median latency",
      value: asMilliseconds(traffic.p50Ms),
      detail: `${traffic.latencySamples} samples`,
    },
    {
      label: "p95 latency",
      value: asMilliseconds(traffic.p95Ms),
      detail: `${traffic.latencySamples} samples`,
    },
    {
      label: "Confirmed spend",
      value: asInr(summary.confirmedSpend.nanorupees),
      detail: `${summary.confirmedSpend.tokens} settled tokens`,
    },
    {
      label: "Fallback attempt rate",
      value: asPercent(traffic.fallbackRate),
      detail: traffic.routingSamples
        ? `${traffic.fallbackAttempts} of ${traffic.routingSamples} routed requests`
        : "Routing samples unavailable",
    },
    {
      label: "Gross cache output estimate",
      value: asInr(cache?.totals.estimatedGrossOutputNanorupees),
      detail: `${cache?.totals.estimatedHitSamples ?? "—"} priced hits`,
    },
    {
      label: "Cache lookup p95",
      value: asMilliseconds(cache?.totals.p95LookupMs),
      detail: `${cache?.totals.embeddingAttempts ?? "—"} embedding attempts`,
    },
  ];

  return (
    <section className="metrics" aria-label="Platform metrics">
      {metrics.map((metric) => (
        <div key={metric.label}>
          <small>{metric.label}</small>
          <strong>{metric.value}</strong>
          <small>{metric.detail}</small>
        </div>
      ))}
    </section>
  );
};

export const CacheOutcomes = ({ cache }: { cache: Summary["cache"] }) => (
  <section className="panel table-wrap">
    <h2>Cache outcomes</h2>
    {cache?.stages.length ? (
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
          {cache.stages.map((row) => (
            <tr key={row.stage}>
              <td>{row.stage}</td>
              <td>{row.hits}</td>
              <td>{row.misses}</td>
              <td>{row.bypasses}</td>
              <td>{row.unavailable}</td>
              <td>{asPercent(row.hitRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p>No cache observations in this window.</p>
    )}
    <p>
      Hit rate uses hits and misses. The gross output estimate excludes input
      and embedding costs.
    </p>
  </section>
);
