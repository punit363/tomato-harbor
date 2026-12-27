"use client";

import { useEffect, useRef, useState } from "react";
import type { TraceEvent } from "@tomato/contracts";
import type { AdminApi } from "./api";
import { asInr, asMilliseconds } from "./metric-format";

type Timeline = {
  events: TraceEvent[];
  terminalObserved: boolean;
  truncated: boolean;
};

const eventTitle = (event: TraceEvent) => {
  if (event.kind === "request") return "Request finished";

  if (event.kind === "budget") return "Budget";

  return event.ordinal === undefined
    ? "Provider attempt"
    : `Provider attempt ${event.ordinal}`;
};

const readable = (value: string) => value.replaceAll("_", " ");

const TimelineEntry = ({ event }: { event: TraceEvent }) => (
  <li className="trace-event">
    <time dateTime={event.occurredAt}>
      {new Date(event.occurredAt).toISOString()}
    </time>
    <div>
      <strong>{eventTitle(event)}</strong>
      {event.status && <span> · {readable(event.status)}</span>}
      {event.httpStatus && <span> · HTTP {event.httpStatus}</span>}
      <ul className="trace-event-facts">
        {event.provider && <li>Provider {event.provider}</li>}
        {event.preferredProvider && (
          <li>Preferred {event.preferredProvider}</li>
        )}
        {(event.fallback || event.fallbackAttempted) && <li>Fallback</li>}
        {event.errorCode && <li>{readable(event.errorCode)}</li>}
        {event.durationMs !== undefined && (
          <li>Duration {asMilliseconds(event.durationMs)}</li>
        )}
        {event.firstChunkMs !== undefined && (
          <li>First chunk {asMilliseconds(event.firstChunkMs)}</li>
        )}
        {event.routingStrategy && <li>Policy {event.routingStrategy}</li>}
        {event.cacheExact && <li>Exact cache {event.cacheExact}</li>}
        {event.cacheSemantic && <li>Semantic cache {event.cacheSemantic}</li>}
        {event.piiStatus && <li>PII {event.piiStatus}</li>}
        {event.topicsStatus && <li>Topics {event.topicsStatus}</li>}
        {event.schemaValidation && (
          <li>Schema {readable(event.schemaValidation)}</li>
        )}
        {event.attemptPurpose && <li>{readable(event.attemptPurpose)}</li>}
        {event.inputTokens !== undefined && (
          <li>{event.inputTokens} input tokens</li>
        )}
        {event.outputTokens !== undefined && (
          <li>{event.outputTokens} output tokens</li>
        )}
        {event.totalNanorupees !== undefined && (
          <li>{asInr(event.totalNanorupees)} settled</li>
        )}
      </ul>
      {(event.attemptId || event.reservationId) && (
        <small className="trace-event-ids">
          {event.attemptId && <span>Attempt {event.attemptId}</span>}
          {event.reservationId && (
            <span>Reservation {event.reservationId}</span>
          )}
        </small>
      )}
    </div>
  </li>
);

export const TraceTimeline = ({
  api,
  requestId,
  close,
}: {
  api: AdminApi;
  requestId: string;
  close: () => void;
}) => {
  const [snapshot, setSnapshot] = useState<Timeline>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    let ignore = false;

    void api(`traces/${requestId}`)
      .then((data) => {
        if (!ignore) setSnapshot(data as unknown as Timeline);
      })
      .catch((reason: unknown) => {
        if (ignore) return;

        setError(
          reason instanceof Error && reason.message === "trace_not_found"
            ? "No persisted events for this request yet."
            : "Could not load this timeline.",
        );
      });

    return () => {
      ignore = true;
    };
  }, [api, requestId, refresh]);

  const sessionId = snapshot?.events.find(
    (event) => event.sessionId,
  )?.sessionId;

  return (
    <section className="panel" aria-label="Request timeline">
      <div className="trace-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            Request timeline
          </h2>
          <code>{requestId}</code>
        </div>
        <div className="filter-row">
          <button
            type="button"
            onClick={() => {
              setError("");
              setSnapshot(undefined);
              setRefresh((value) => value + 1);
            }}
          >
            Refresh timeline
          </button>
          <button type="button" onClick={close}>
            Close
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!snapshot && !error && <p role="status">Loading timeline…</p>}
      {snapshot && (
        <>
          {!snapshot.terminalObserved && (
            <p role="status">The final request event is not available yet.</p>
          )}
          {snapshot.truncated && (
            <p role="status">
              Showing the earliest 500 events. More events exist.
            </p>
          )}
          {sessionId && (
            <p className="trace-meta">
              Session <code>{sessionId}</code>
            </p>
          )}
          <ol className="trace-timeline">
            {snapshot.events.map((event) => (
              <TimelineEntry event={event} key={event.eventId} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
};
