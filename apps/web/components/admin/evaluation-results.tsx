"use client";

import { useState } from "react";
import type { EvaluationScoreReport } from "@tomato/contracts";
import { asInr, asMilliseconds, asPercent } from "./metric-format";

type Case = EvaluationScoreReport["cases"][number];
const keyOf = (item: Pick<Case, "promptVersion" | "provider" | "model">) =>
  JSON.stringify([item.promptVersion, item.provider, item.model]);

const fields = [
  ["decision", "Decision"],
  ["refundPaise", "Refund (paise)"],
  ["reasonCode", "Reason"],
  ["nextTool", "Next tool"],
] as const;

const CaseDetails = ({ item }: { item: Case }) => (
  <details className="case-details">
    <summary>
      {item.caseId} · {item.outcome.replaceAll("_", " ")} · v
      {item.promptVersion} · {item.model}
    </summary>
    <small>
      {item.category} · {item.language}
      {item.errorCode ? ` · ${item.errorCode}` : ""}
    </small>
    <table>
      <thead>
        <tr>
          <th>Field</th>
          <th>Expected</th>
          <th>Predicted</th>
        </tr>
      </thead>
      <tbody>
        {fields.map(([field, label]) => (
          <tr
            key={field}
            className={
              item.mismatchedFields.includes(field)
                ? "case-mismatch"
                : undefined
            }
          >
            <th scope="row">{label}</th>
            <td>{item.expected[field]}</td>
            <td>{item.prediction?.[field] ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
    {item.requestId && <small>Request ID {item.requestId}</small>}
  </details>
);

export const EvaluationResults = ({
  report,
}: {
  report: EvaluationScoreReport;
}) => {
  const [group, setGroup] = useState("");
  const [incorrectOnly, setIncorrectOnly] = useState(true);
  const cases = report.cases.filter(
    (item) =>
      (!group || keyOf(item) === group) &&
      (!incorrectOnly || (!item.correct && item.outcome !== "unscored")),
  );

  return (
    <>
      <section className="panel table-wrap">
        <h2>{report.promptName}</h2>
        <p>
          {report.terminalCases}/{report.expectedCases} finished ·{" "}
          {report.complete ? report.status.replaceAll("_", " ") : "In progress"}{" "}
          · {report.correct} exact matches
        </p>
        <small>
          {report.dataset.id} v{report.dataset.version} · {report.scorerVersion}
        </small>
        <table>
          <thead>
            <tr>
              <th>Prompt and model</th>
              <th>Coverage</th>
              <th>Accuracy</th>
              <th>Mean / p95</th>
              <th>Tokens</th>
              <th>Confirmed spend</th>
              <th>Cost per correct</th>
            </tr>
          </thead>
          <tbody>
            {report.groups.map((item) => (
              <tr key={keyOf(item)}>
                <td>
                  v{item.promptVersion} · {item.provider}
                  <small>{item.model}</small>
                </td>
                <td>
                  {item.terminalCases}/{item.expectedCases}
                  <small>
                    {item.failed} failed · {item.uncertain} uncertain
                    {item.invalidPredictions
                      ? ` · ${item.invalidPredictions} invalid`
                      : ""}
                  </small>
                </td>
                <td>
                  {asPercent(item.accuracy)}
                  <small>
                    {item.correct} exact matches{item.complete ? "" : " so far"}
                  </small>
                </td>
                <td>
                  {asMilliseconds(item.latency.meanMs)} /{" "}
                  {asMilliseconds(item.latency.p95Ms)}
                  <small>{item.latency.sampleCount} samples</small>
                </td>
                <td>
                  {item.finalResponseUsage.sampleCount
                    ? item.finalResponseUsage.totalTokens
                    : "—"}
                  <small>
                    {item.finalResponseUsage.sampleCount} final responses
                  </small>
                </td>
                <td>
                  {item.cost.confirmedCases
                    ? asInr(item.cost.confirmedNanorupees)
                    : "—"}
                  <small>
                    {item.cost.confirmedCases}/{item.expectedCases} known
                  </small>
                </td>
                <td>{asInr(item.cost.costPerCorrectNanorupees)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Accuracy includes every planned case in a finished group. Token counts
          cover final responses. Spend is a subtotal when some costs are
          unknown.
        </p>
      </section>
      <section className="panel">
        <h2>Case results</h2>
        <div className="filter-row">
          <label>
            Prompt and model
            <select
              value={group}
              onChange={(event) => setGroup(event.target.value)}
            >
              <option value="">All combinations</option>
              {report.groups.map((item) => (
                <option value={keyOf(item)} key={keyOf(item)}>
                  v{item.promptVersion} · {item.model}
                </option>
              ))}
            </select>
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={incorrectOnly}
              onChange={(event) => setIncorrectOnly(event.target.checked)}
            />
            Show mismatches and failures only
          </label>
        </div>
        {cases.length ? (
          cases.map((item) => <CaseDetails item={item} key={item.caseIndex} />)
        ) : (
          <p>No cases match this filter.</p>
        )}
      </section>
    </>
  );
};
