"use client";
import Link from "next/link";
import { Brand } from "../brand";
import { Icon } from "../icon";
import { useEffect, useMemo, useState } from "react";
import { adminApi } from "./api";
import { AdminSignIn, adminSessionRequest } from "./sign-in";
import { TeamsPanel } from "./teams-panel";
import { KeysPanel } from "./keys-panel";
import { SettingsPanel } from "./settings-panel";
import { ExperimentsPanel } from "./experiments/experiments-panel";
import { EvaluationPanel } from "./evaluation-panel";
import { AnalyticsPanel } from "./analytics-panel";
import { TracePanel } from "./trace-panel";
import { Sidebar, sectionHelp, type Section } from "./sidebar";

export const AdminConsole = ({ demo = false }: { demo?: boolean }) => {
  const [connected, setConnected] = useState<boolean | null>(
    demo ? true : null,
  );
  const [sessionError, setSessionError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [team, setTeam] = useState("");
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

  if (!connected && !demo) {
    return (
      <main className="operator-login">
        <Brand />
        {sessionError && <p role="alert">{sessionError}</p>}
        {connected === null ? (
          <p role="status">Checking your session…</p>
        ) : (
          <AdminSignIn
            onSignIn={() => {
              setConnected(true);
              setSessionError("");
            }}
          />
        )}
        <Link href="/demo">
          Explore the judge demo without a key <Icon name="arrow" />
        </Link>
      </main>
    );
  }

  return (
    <div className="console">
      <Sidebar section={section} select={setSection} demo={demo} />
      <main>
        <header className="console-header">
          <span>
            {demo ? "Demo walkthrough" : "Platform operations"} / {section}
          </span>
          <span className="session-indicator" data-active={connected === true}>
            {connected
              ? "Signed in"
              : connected === null
                ? "Checking session"
                : "Signed out"}
          </span>
        </header>
        <div className="content">
          {demo && (
            <section className="demo-notice" aria-label="Demo environment">
              <h2>Demo walkthrough</h2>
              <p>
                You can use the dashboard controls in this shared sandbox. Its
                data resets when the sandbox database restarts, and demo keys
                cannot call live models. The{" "}
                <Link href="/admin">
                  <u>regular operator console</u>
                </Link>{" "}
                requires an administrator key.
              </p>
            </section>
          )}
          {connected && (
            <div className="title-row">
              <div>
                <h1>{section}</h1>
                <p>{sectionHelp[section]}</p>
              </div>
              {demo && (
                <form action="/demo/session?end=1" method="post">
                  <button type="submit">End demo session</button>
                </form>
              )}
              {!demo && (
                <button disabled={signingOut} onClick={() => void signOut()}>
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              )}
            </div>
          )}
          {sessionError && <p role="alert">{sessionError}</p>}
          {!connected ? (
            <Link href="/demo">
              <u>Restart demo</u>
            </Link>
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
                <TeamsPanel api={api} select={select} />
              ) : section === "Analytics" && (!team || validTeam) ? (
                <AnalyticsPanel api={api} team={team} />
              ) : section === "Traces" && (!team || validTeam) ? (
                <TracePanel key={team} api={api} team={team} />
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
