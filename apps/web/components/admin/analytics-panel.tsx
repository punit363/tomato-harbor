"use client";

import { useEffect, useState } from "react";
import { judgeDemo } from "@tomato/contracts";
import type { AdminApi } from "./api";
import { asInr } from "./metric-format";
import {
  AnalyticsOverview,
  CacheOutcomes,
  type Summary,
} from "./analytics-summary";

type Spend = { settlements: string; tokens: string; nanorupees: string };
type SpendPage = {
  items: (Spend & { teamId: string })[];
  nextTeamId: string | null;
};

export const AnalyticsPanel = ({
  api,
  team,
  demo = false,
}: {
  api: AdminApi;
  team: string;
  demo?: boolean;
}) => {
  const [hours, setHours] = useState(demo ? 0 : 24);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    id: string;
    query: string;
    summary: Summary;
    spend: SpendPage;
  } | null>(null);
  const [error, setError] = useState<{ id: string; detail: string } | null>(
    null,
  );
  const [paging, setPaging] = useState(false);
  const id = `${team}:${hours}:${refresh}`;
  const current = snapshot?.id === id ? snapshot : null;

  useEffect(() => {
    let ignore = false;
    const to = hours ? new Date() : new Date(judgeDemo.activityEnd);
    const from = new Date(
      to.getTime() - (hours || judgeDemo.activityHours) * 3_600_000,
    );

    const query = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
    });

    if (team) query.set("teamId", team);

    void Promise.all([
      api(`observability/summary?${query}`),
      api(`observability/spend?${query}`),
    ])
      .then(([summary, spend]) => {
        if (!ignore)
          setSnapshot({
            id,
            query: query.toString(),
            summary: summary as unknown as Summary,
            spend: spend as unknown as SpendPage,
          });
      })
      .catch(() => {
        if (!ignore)
          setError({
            id,
            detail: "Analytics could not be loaded. Refresh to try again.",
          });
      });

    return () => {
      ignore = true;
    };
  }, [api, team, hours, id]);

  const more = async () => {
    if (!current?.spend.nextTeamId) return;

    const query = new URLSearchParams(current.query);

    query.set("afterTeamId", current.spend.nextTeamId);
    setPaging(true);
    setError(null);

    try {
      const page = (await api(
        `observability/spend?${query}`,
      )) as unknown as SpendPage;

      setSnapshot((previous) =>
        previous?.id === id
          ? {
              ...previous,
              spend: {
                items: [...previous.spend.items, ...page.items],
                nextTeamId: page.nextTeamId,
              },
            }
          : previous,
      );
    } catch {
      setError({
        id,
        detail: "More spending rows could not be loaded. Try again.",
      });
    } finally {
      setPaging(false);
    }
  };

  return (
    <>
      <section className="panel">
        <div className="filter-row">
          <label>
            Time window
            <select
              value={hours}
              onChange={(event) => setHours(Number(event.target.value))}
            >
              {demo && <option value={0}>Sample activity</option>}
              <option value={1}>Last hour</option>
              <option value={24}>Last 24 hours</option>
              <option value={168}>Last 7 days</option>
            </select>
          </label>
          <button onClick={() => setRefresh((value) => value + 1)}>
            Refresh
          </button>
        </div>
        {current ? (
          <small>
            Window ends {new Date(current.summary.window.to).toLocaleString()}.
            Persisted traces may lag traffic.
          </small>
        ) : null}
        {error?.id === id ? (
          <p role="alert">{error.detail}</p>
        ) : !current ? (
          <p role="status">Loading analytics…</p>
        ) : null}
      </section>
      {current && (
        <>
          <AnalyticsOverview summary={current.summary} />
          <section className="panel table-wrap">
            <h2>Confirmed spend by team</h2>
            {current.spend.items.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Team ID</th>
                    <th>Settlements</th>
                    <th>Tokens</th>
                    <th>INR</th>
                  </tr>
                </thead>
                <tbody>
                  {current.spend.items.map((row) => (
                    <tr key={row.teamId}>
                      <td>{row.teamId}</td>
                      <td>{row.settlements}</td>
                      <td>{row.tokens}</td>
                      <td>{asInr(row.nanorupees)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>No settled usage in this window.</p>
            )}
            {current.spend.nextTeamId && (
              <button
                className="table-action"
                disabled={paging}
                onClick={() => void more()}
              >
                More teams
              </button>
            )}
          </section>
          <CacheOutcomes cache={current.summary.cache} />
        </>
      )}
    </>
  );
};
