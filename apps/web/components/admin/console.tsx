"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { judgeDemo } from "@tomato/contracts";
import { adminApi } from "./api";
import { AdminSignIn, adminSessionRequest } from "./sign-in";
import { TeamsPanel } from "./teams-panel";
import { KeysPanel } from "./keys-panel";
import { SettingsPanel } from "./settings-panel";
import { ExperimentsPanel } from "./experiments/experiments-panel";
import { EvaluationPanel } from "./evaluation-panel";
import { AnalyticsPanel } from "./analytics-panel";
import { TracePanel } from "./trace-panel";

const sections = [
  "Teams",
  "API keys",
  "Budgets",
  "Routing",
  "Guardrails",
  "Cache",
  "Analytics",
  "Traces",
  "Evaluations",
  "Experiments",
] as const;
type Section = (typeof sections)[number];

export const AdminConsole = ({ demo = false }: { demo?: boolean }) => {
  const [connected, setConnected] = useState<boolean | null>(
    demo ? true : null,
  );
  const [sessionError, setSessionError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [team, setTeam] = useState(demo ? judgeDemo.teamId : "");
  const [section, setSection] = useState<Section>(demo ? "Teams" : "Analytics");
  const [generation, setGeneration] = useState(0);
  const api = useMemo(
    () =>
      adminApi(
        () => {
          setConnected(false);
          setTeam("");
          setSessionError("Your session ended. Sign in again to continue.");
        },
        demo ? "/demo/api" : "/api/admin",
      ),
    [demo],
  );
  const validTeam = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(team);

  useEffect(() => {
    if (demo) return;

    const abort = new AbortController();

    void adminSessionRequest("GET", undefined, abort.signal)
      .then(async (response) => {
        if (!response.ok) throw new Error("Session check failed");

        const session = await response.json();

        if (!abort.signal.aborted) setConnected(session.connected === true);
      })
      .catch(() => {
        if (!abort.signal.aborted) setConnected(false);
      });

    return () => abort.abort();
  }, [demo]);

  const select = (id: string) => {
    setTeam(id);
    setSection("Budgets");
    setGeneration((n) => n + 1);
  };

  const signOut = async () => {
    setSigningOut(true);
    setSessionError("");

    try {
      const response = await adminSessionRequest("DELETE");

      if (!response.ok) throw new Error("Sign-out failed");

      setConnected(false);
      setTeam("");
      setGeneration((n) => n + 1);
    } catch {
      setSessionError("Could not sign out. Try again.");
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="console">
      <aside>
        <Link className="brand" href="/">
          ◉{" "}
          <span>
            Tomato<small>AI Platform</small>
          </span>
        </Link>
        <p className="nav-label">Administration</p>
        <nav aria-label="Administration">
          {sections.map((item) => (
            <button
              key={item}
              aria-current={section === item ? "page" : undefined}
              onClick={() => setSection(item)}
            >
              {item}
            </button>
          ))}
        </nav>
        <Link className="refund-demo-link" href={demo ? "/" : "/refund"}>
          {demo ? "Public walkthrough" : "Refund demo"}
        </Link>
        <p className="aside-note">
          One gateway.
          <br />
          Team-level control.
        </p>
      </aside>
      <main>
        <header>
          <span>
            {demo ? "Demo walkthrough" : "Platform operations"} / {section}
          </span>
          <span>
            {connected
              ? "Signed in"
              : connected === null
                ? "Checking session"
                : "Signed out"}
          </span>
        </header>
        <div className="content">
          {demo && (
            <section className="panel" aria-label="Demo environment">
              <h2>Demo walkthrough</h2>
              <p>
                Refund Support is preloaded with a budget, routing policy and
                sample activity. Open Analytics or Traces to explore. This
                shared sandbox resets when its database restarts, and demo keys
                cannot call live models. The{" "}
                <Link href="/admin">
                  <u>regular operator console</u>
                </Link>{" "}
                requires an administrator key.
              </p>
            </section>
          )}
          <div className="title-row">
            <div>
              <h1>{section}</h1>
              <p>Manage the boundaries your teams build on.</p>
            </div>
            {connected && demo && (
              <form action="/demo/session?end=1" method="post">
                <button type="submit">End demo session</button>
              </form>
            )}
            {connected && !demo && (
              <button disabled={signingOut} onClick={() => void signOut()}>
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
            )}
          </div>
          {sessionError && <p role="alert">{sessionError}</p>}
          {connected === null ? (
            <p role="status">Checking your session…</p>
          ) : !connected && demo ? (
            <Link href="/demo">
              <u>Restart demo</u>
            </Link>
          ) : !connected ? (
            <AdminSignIn
              onSignIn={() => {
                setConnected(true);
                setSessionError("");
              }}
            />
          ) : (
            <div key={generation}>
              {section !== "Teams" && (
                <section className="team-scope">
                  <label>
                    Team UUID
                    <input
                      value={team}
                      onChange={(event) => {
                        setTeam(event.target.value);
                      }}
                      placeholder={
                        section === "Analytics" || section === "Traces"
                          ? "All teams when blank"
                          : "Select a team or enter its UUID"
                      }
                    />
                  </label>
                </section>
              )}
              {section === "Teams" ? (
                <TeamsPanel api={api} select={select} autoLoad={demo} />
              ) : section === "Analytics" && (!team || validTeam) ? (
                <AnalyticsPanel api={api} team={team} demo={demo} />
              ) : section === "Traces" && (!team || validTeam) ? (
                <TracePanel key={team} api={api} team={team} demo={demo} />
              ) : !validTeam ? (
                <section className="panel">
                  <p>Select a team from Teams to continue.</p>
                </section>
              ) : (
                <div key={team}>
                  {section === "API keys" ? (
                    <KeysPanel api={api} team={team} />
                  ) : section === "Evaluations" ? (
                    <EvaluationPanel api={api} team={team} />
                  ) : section === "Experiments" ? (
                    <ExperimentsPanel api={api} team={team} />
                  ) : (
                    <SettingsPanel
                      key={section}
                      api={api}
                      team={team}
                      kind={
                        section === "Budgets"
                          ? "budget"
                          : section === "Guardrails"
                            ? "guardrails/topics"
                            : section === "Cache"
                              ? "cache"
                              : "routing"
                      }
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
