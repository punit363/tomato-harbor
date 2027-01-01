"use client";
import { useState } from "react";
import type { AdminApi } from "./api";
import { ActionForm, Field } from "./action-form";

export const SettingsPanel = ({
  api,
  team,
  kind,
}: {
  api: AdminApi;
  team: string;
  kind: "budget" | "cache" | "routing" | "guardrails/topics";
}) => {
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState("");
  const [loaded, setLoaded] = useState(false);
  const read = async () => {
    const data = await api(`teams/${team}/${kind}`);

    setSaved(data);
    setDraft(
      JSON.stringify(kind === "routing" ? data.config : data.topics, null, 2),
    );
    setLoaded(true);
    setRefresh((n) => n + 1);
  };
  const limit = saved?.limits as
    { tokens: string | null; inr: string | null } | undefined;

  return (
    <>
      <ActionForm
        title={
          kind === "guardrails/topics"
            ? "Blocked topics"
            : `${kind[0]!.toUpperCase()}${kind.slice(1)} settings`
        }
        label="Load current settings"
        successMessage="Settings loaded."
        submit={read}
      >
        <p>
          Load the current values before editing. Reload after a revision
          conflict.
        </p>
      </ActionForm>
      {loaded && (
        <ActionForm
          key={refresh}
          title="Edit configuration"
          confirm={
            kind === "budget"
              ? "Apply these budget limits to live inference?"
              : "Apply this policy to live inference?"
          }
          submit={async (data) => {
            const body =
              kind === "budget"
                ? {
                    token_limit:
                      String(data.get("tokens") ?? "").trim() || null,
                    budget_inr: String(data.get("inr") ?? "").trim() || null,
                  }
                : kind === "cache"
                  ? {
                      expectedRevision: saved!.revision,
                      ttlSeconds: Number(data.get("ttl")),
                      minSimilarity: Number(data.get("threshold")),
                    }
                  : kind === "routing"
                    ? {
                        expectedRevision: saved!.revision,
                        config: JSON.parse(draft),
                      }
                    : {
                        expectedRevision: saved!.revision,
                        topics: JSON.parse(draft),
                      };

            await api(`teams/${team}/${kind}`, "PUT", body);
            await read();
          }}
        >
          {kind === "budget" ? (
            <>
              <label>
                Monthly token limit · blank is unlimited
                <input
                  name="tokens"
                  inputMode="numeric"
                  defaultValue={limit?.tokens ?? ""}
                  pattern="[0-9]*"
                />
              </label>
              <label>
                Monthly INR limit · blank is unlimited
                <input
                  name="inr"
                  inputMode="decimal"
                  defaultValue={limit?.inr ?? ""}
                />
              </label>
              <p>Zero disables new paid calls. Cache hits may remain free.</p>
            </>
          ) : kind === "cache" ? (
            <>
              <Field
                name="ttl"
                label="Cache lifetime (seconds)"
                type="number"
                min={1}
                max={86400}
                value={Number(saved!.ttlSeconds)}
              />
              <Field
                name="threshold"
                label="Minimum cosine similarity"
                type="number"
                min={0.8}
                max={1}
                step="any"
                value={Number(saved!.minSimilarity)}
              />
              <p>
                Saving invalidates the current cache namespace. Thresholds
                require calibration.
              </p>
            </>
          ) : (
            <>
              <label>
                {kind === "routing"
                  ? "Routing configuration JSON"
                  : "Blocked topic definitions JSON"}
                <textarea
                  rows={14}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  required
                  spellCheck={false}
                />
              </label>
              <p>
                {kind === "routing"
                  ? "Set defaultPolicy.strategy to priority, cheapest, fastest or quality. Candidate models must be configured upstream; quality requires scores. Preserve routes when editing."
                  : 'Each topic needs an id and phrases, for example [{"id":"gambling","phrases":["gambling"]}]. Matching uses literal phrases.'}
              </p>
            </>
          )}
        </ActionForm>
      )}
      {saved && (
        <details className="panel">
          <summary>Current usage and configuration</summary>
          <pre>{JSON.stringify(saved, null, 2)}</pre>
        </details>
      )}
    </>
  );
};
