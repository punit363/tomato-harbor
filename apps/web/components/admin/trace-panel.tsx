"use client";

import { useState, type FormEvent } from "react";
import type { AdminApi } from "./api";
import { TraceSearchResults } from "./trace-search-results";
import { TraceTimeline } from "./trace-timeline";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export const TracePanel = ({ api, team }: { api: AdminApi; team: string }) => {
  const [hours, setHours] = useState(24);
  const [status, setStatus] = useState("");
  const [provider, setProvider] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [searchError, setSearchError] = useState("");
  const [search, setSearch] = useState({
    query: new URLSearchParams(team ? { teamId: team } : {}).toString(),
    revision: 0,
  });
  const [requestId, setRequestId] = useState("");
  const [selected, setSelected] = useState("");
  const [lookupError, setLookupError] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const session = sessionId.trim();

    if (
      session &&
      (!team ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
          session,
        ))
    ) {
      setSearchError(
        "Enter a team UUID and a valid session UUID to search by session.",
      );
      return;
    }

    setSearchError("");

    const to = new Date();
    const query = new URLSearchParams({
      to: to.toISOString(),
      from: new Date(to.getTime() - hours * 3_600_000).toISOString(),
    });

    if (team) query.set("teamId", team);
    if (session) query.set("sessionId", session);
    if (status) query.set("status", status);
    if (provider) query.set("provider", provider);

    setSearch((previous) => ({
      query: query.toString(),
      revision: previous.revision + 1,
    }));
  };

  const select = (id: string) => {
    setSelected(id.toLowerCase());
    setRequestId(id.toLowerCase());
    setLookupError(false);
  };

  const lookup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const id = requestId.trim();

    if (!uuid.test(id)) {
      setLookupError(true);
      return;
    }

    select(id);
  };

  return (
    <>
      <section className="panel">
        <form className="filter-row trace-filters" onSubmit={submit}>
          <label>
            Time window
            <select
              value={hours}
              onChange={(event) => setHours(Number(event.target.value))}
            >
              <option value={1}>Last hour</option>
              <option value={24}>Last 24 hours</option>
              <option value={168}>Last 7 days</option>
            </select>
          </label>
          <label>
            Outcome
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">All outcomes</option>
              <option value="success">Success</option>
              <option value="error">Error</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>
          <label>
            Attempted provider
            <select
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
            >
              <option value="">All providers</option>
              <option value="openai">OpenAI</option>
              <option value="gemini">Gemini</option>
            </select>
          </label>
          <label>
            Session UUID
            <input
              autoComplete="off"
              spellCheck={false}
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
            />
          </label>
          <button type="submit">Search traces</button>
        </form>
        {searchError && <div role="alert">{searchError}</div>}
        <form className="filter-row trace-filters" onSubmit={lookup}>
          <label>
            Request UUID
            <input
              autoComplete="off"
              spellCheck={false}
              value={requestId}
              onChange={(event) => {
                setRequestId(event.target.value);
                setLookupError(false);
              }}
            />
          </label>
          <button type="submit">Open by ID</button>
        </form>
        {lookupError && <div role="alert">Enter a valid request UUID.</div>}
      </section>
      {selected && (
        <TraceTimeline
          key={selected}
          api={api}
          requestId={selected}
          close={() => setSelected("")}
        />
      )}
      <TraceSearchResults
        key={search.revision}
        api={api}
        query={search.query}
        selected={selected}
        select={select}
      />
    </>
  );
};
