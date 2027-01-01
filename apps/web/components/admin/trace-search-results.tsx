"use client";

import { useEffect, useState } from "react";
import type { TraceEvent } from "@tomato/contracts";
import type { AdminApi } from "./api";
import { asMilliseconds } from "./metric-format";

type TracePage = {
  window: { from: string; to: string };
  items: TraceEvent[];
  nextCursor: string | null;
};

export const TraceSearchResults = ({
  api,
  query,
  selected,
  select,
}: {
  api: AdminApi;
  query: string;
  selected: string;
  select: (requestId: string) => void;
}) => {
  const [page, setPage] = useState<TracePage>();
  const [error, setError] = useState("");
  const [paging, setPaging] = useState(false);

  useEffect(() => {
    let ignore = false;

    void api(`traces?${query}`)
      .then((data) => {
        if (!ignore) setPage(data as unknown as TracePage);
      })
      .catch(() => {
        if (!ignore) setError("Trace search failed. Run the search again.");
      });

    return () => {
      ignore = true;
    };
  }, [api, query]);

  const more = async () => {
    if (!page?.nextCursor) return;

    const filters = new URLSearchParams(query);

    filters.set("from", page.window.from);
    filters.set("to", page.window.to);
    filters.set("cursor", page.nextCursor);
    setPaging(true);
    setError("");

    try {
      const next = (await api(`traces?${filters}`)) as unknown as TracePage;
      const existingIds = new Set(page.items.map((item) => item.requestId));

      setPage({
        ...next,
        items: [
          ...page.items,
          ...next.items.filter((item) => !existingIds.has(item.requestId)),
        ],
      });
    } catch {
      setError("More traces could not be loaded. Try again.");
    } finally {
      setPaging(false);
    }
  };

  return (
    <section className="panel">
      <h2>Requests</h2>
      {error && <p role="alert">{error}</p>}
      {!page && !error && <p role="status">Loading traces…</p>}
      {page && (
        <>
          <p className="trace-meta">
            {new Date(page.window.from).toLocaleString()} to{" "}
            {new Date(page.window.to).toLocaleString()}
          </p>
          {page.items.length === 0 ? (
            <p>No completed requests match these filters.</p>
          ) : (
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="Search results"
            >
              <table className="trace-table">
                <thead>
                  <tr>
                    <th scope="col">Request</th>
                    <th scope="col">Outcome</th>
                    <th scope="col">Serving provider</th>
                    <th scope="col">Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((item) => (
                    <tr key={item.requestId}>
                      <td>
                        <button
                          className="trace-request"
                          type="button"
                          aria-pressed={selected === item.requestId}
                          onClick={() => select(item.requestId)}
                        >
                          {item.requestId}
                        </button>
                        <small>
                          {new Date(item.occurredAt).toLocaleString()}
                        </small>
                      </td>
                      <td>
                        <span className="outcome" data-status={item.status}>
                          {item.status ?? "—"} {item.httpStatus ?? ""}
                        </span>
                      </td>
                      <td>
                        {item.provider ?? "—"}
                        {item.fallbackAttempted && (
                          <small>Fallback attempted</small>
                        )}
                      </td>
                      <td>{asMilliseconds(item.durationMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {page.nextCursor && (
            <button type="button" disabled={paging} onClick={() => void more()}>
              {paging ? "Loading…" : "More traces"}
            </button>
          )}
        </>
      )}
    </section>
  );
};
