import { asInr, asMilliseconds, asPercent } from "../metric-format";
import type { Comparison, ExperimentReport, Provider, Variant } from "./types";

export const providerLabel = (provider: Provider) =>
  provider === "openai" ? "OpenAI" : "Gemini";

const timestamp = (value: string) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));

const shape = (valid: boolean | null) =>
  valid === null ? "Unavailable" : valid ? "Valid" : "Invalid";

const VariantTable = ({ items }: { items: Variant[] }) => (
  <table className="experiment-variants">
    <caption className="experiment-caption">
      Assignment and actual serving outcomes
    </caption>
    <thead>
      <tr>
        <th scope="col">Variant / assigned provider</th>
        <th scope="col">Requests</th>
        <th scope="col">Served by OpenAI / Gemini</th>
        <th scope="col">Success / fallback</th>
        <th scope="col">p50 / p95 latency</th>
        <th scope="col">Confirmed spend</th>
      </tr>
    </thead>
    <tbody>
      {items.map((row) => (
        <tr key={`${row.variant}:${row.assignedProvider}`}>
          <th scope="row">
            {row.variant.toUpperCase()} · {providerLabel(row.assignedProvider)}
          </th>
          <td>
            {row.requests}
            <small>
              {row.errors} errors · {row.cancellations} cancelled
            </small>
          </td>
          <td>
            {row.servingOpenai} / {row.servingGemini}
            <small>{row.unserved} unserved</small>
          </td>
          <td>
            {asPercent(row.successRate)} / {asPercent(row.fallbackRate)}
            <small>
              {row.schemaValid} valid · {row.schemaFailures} schema failures
            </small>
          </td>
          <td>
            {asMilliseconds(row.p50Ms)} / {asMilliseconds(row.p95Ms)}
          </td>
          <td>{asInr(row.confirmedNanorupees)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

const ShadowTable = ({ items }: { items: Comparison[] }) => (
  <table className="experiment-shadows">
    <caption className="experiment-caption">
      Primary and shadow-candidate comparisons
    </caption>
    <thead>
      <tr>
        <th scope="col">FAQ intent</th>
        <th scope="col">Primary → candidate</th>
        <th scope="col">Latency</th>
        <th scope="col">Confirmed spend</th>
        <th scope="col">Answer validity</th>
        <th scope="col">Candidate status</th>
      </tr>
    </thead>
    <tbody>
      {items.map((row) => (
        <tr key={row.requestId}>
          <th scope="row">
            {row.intent.replaceAll("-", " ")}
            <small>{timestamp(row.createdAt)} UTC</small>
            <code className="experiment-request" title={row.requestId}>
              {row.requestId}
            </code>
          </th>
          <td>
            {providerLabel(row.primaryProvider)} →{" "}
            {providerLabel(row.candidateProvider)}
          </td>
          <td>
            {asMilliseconds(row.primaryMs)} → {asMilliseconds(row.candidateMs)}
          </td>
          <td>
            {asInr(row.primaryConfirmedNanorupees)} →{" "}
            {asInr(row.candidateNanorupees)}
          </td>
          <td>
            {shape(row.primaryValid)} → {shape(row.candidateValid)}
            {row.validityAgreement !== null && (
              <small>{row.validityAgreement ? "Agrees" : "Differs"}</small>
            )}
          </td>
          <td>{row.status.replaceAll("_", " ")}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

export const ExperimentResults = ({ report }: { report: ExperimentReport }) => (
  <section className="panel" aria-label="Experiment results">
    <h2>{report.mode === "ab" ? "A/B results" : "Shadow comparisons"}</h2>
    <p className="experiment-window">
      {timestamp(report.window.from)} – {timestamp(report.window.to)} UTC
    </p>
    {!report.items.length ? (
      <p>No experiment records in this window.</p>
    ) : (
      <div
        className="table-wrap"
        tabIndex={0}
        role="region"
        aria-label="Scrollable experiment results"
      >
        {report.mode === "ab" ? (
          <VariantTable items={report.items} />
        ) : (
          <ShadowTable items={report.items} />
        )}
      </div>
    )}
    {report.mode === "ab" ? (
      <small>
        Confirmed spend and outcomes reflect persisted traces. Refund resolution
        rate{" "}
        {report.refundResolutionRate === null
          ? "is unavailable"
          : asPercent(report.refundResolutionRate)}
        .
      </small>
    ) : (
      <small>
        {report.truncated ? "Showing the newest 50 comparisons. " : ""}
        Validity compares answer shape. Candidate latency includes its gateway
        request and budget check.
      </small>
    )}
  </section>
);
