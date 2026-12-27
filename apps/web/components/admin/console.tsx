"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { adminApi } from "./api";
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

export const AdminConsole = () => {
  const [key, setKey] = useState("");
  const [draftKey, setDraftKey] = useState("");
  const [team, setTeam] = useState("");
  const [section, setSection] = useState<Section>("Analytics");
  const [generation, setGeneration] = useState(0);
  const api = useMemo(() => adminApi(key), [key]);
  const validTeam = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(team);
  const select = (id: string) => {
    setTeam(id);
    setSection("Budgets");
    setGeneration((n) => n + 1);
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
        <Link className="refund-demo-link" href="/refund">
          Refund demo
        </Link>
        <p className="aside-note">
          One gateway.
          <br />
          Team-level control.
        </p>
      </aside>
      <main>
        <header>
          <span>Platform operations / {section}</span>
          <span>{key ? "Admin credential loaded" : "Disconnected"}</span>
        </header>
        <div className="content">
          <div className="title-row">
            <div>
              <h1>{section}</h1>
              <p>Manage the boundaries your teams build on.</p>
            </div>
            {key && (
              <button
                onClick={() => {
                  setKey("");
                  setDraftKey("");
                  setTeam("");
                  setGeneration((n) => n + 1);
                }}
              >
                Disconnect
              </button>
            )}
          </div>
          {!key ? (
            <section className="panel connect">
              <h2>Connect to your platform</h2>
              <p>
                Enter the separate administrator key. It stays in this page’s
                memory and clears on disconnect or refresh. Provider credentials
                are never needed here.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  setKey(draftKey);
                  setDraftKey("");
                }}
              >
                <label>
                  Administrator key
                  <input
                    type="password"
                    value={draftKey}
                    onChange={(event) => setDraftKey(event.target.value)}
                    minLength={32}
                    maxLength={4096}
                    required
                    autoComplete="off"
                  />
                </label>
                <button>Connect</button>
              </form>
            </section>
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
