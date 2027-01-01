"use client";
import { useState } from "react";
import type { AdminApi } from "./api";
import { ActionForm, Field } from "./action-form";

type Key = {
  id: string;
  name: string;
  prefix: string;
  rpm: number | null;
  revokedAt: string | null;
};

export const KeysPanel = ({ api, team }: { api: AdminApi; team: string }) => {
  const [keys, setKeys] = useState<Key[]>([]);
  const [secrets, setSecrets] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [after, setAfter] = useState<string | null>(null);
  const load = async (cursor?: string) => {
    const data = await api(
      `teams/${team}/keys${cursor ? `?after=${cursor}` : ""}`,
    );

    setKeys((old) =>
      cursor ? [...old, ...(data.items as Key[])] : (data.items as Key[]),
    );
    setAfter(data.next as string | null);
  };
  const act = async (key: Key, rotate: boolean) => {
    if (
      !window.confirm(
        rotate
          ? "Rotate this key? The old key will stop working."
          : "Revoke this key? Applications using it will stop working.",
      )
    )
      return;

    try {
      const data = await api(
        `teams/${team}/keys/${key.id}${rotate ? "/rotate" : ""}`,
        rotate ? "POST" : "DELETE",
        rotate ? { name: key.name, rpm: key.rpm } : undefined,
      );

      if (rotate) setSecrets((old) => [...old, String(data.api_key)]);

      await load();
      setMessage("Key updated.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    }
  };

  return (
    <>
      <ActionForm
        title="API keys"
        label="Refresh keys"
        successMessage="Keys refreshed."
        submit={() => load()}
      >
        <p>Only key prefixes are listed. Full keys cannot be recovered.</p>
      </ActionForm>
      <section className="panel">
        <p role="status">{message}</p>
        {keys.map((key) => (
          <div className="key-row" key={key.id}>
            <span>
              {key.name}
              <small>
                {key.prefix}… · {key.rpm ?? "Unlimited"} RPM ·{" "}
                {key.revokedAt ? "Revoked" : "Active"}
              </small>
            </span>
            {!key.revokedAt && (
              <span>
                <button onClick={() => act(key, true)}>Rotate</button>
                <button onClick={() => act(key, false)}>Revoke</button>
              </span>
            )}
          </div>
        ))}
        {!keys.length && <p>No keys loaded.</p>}
        {after && (
          <button
            onClick={() =>
              load(after).catch(() => setMessage("Could not load keys."))
            }
          >
            Load more keys
          </button>
        )}
      </section>
      <ActionForm
        title="Issue key"
        label="Create API key"
        submit={async (data) => {
          const result = await api(`teams/${team}/keys`, "POST", {
            name: data.get("name"),
            rpm: Number(data.get("rpm")),
          });
          setSecrets((old) => [...old, String(result.api_key)]);
          await load();
        }}
      >
        <Field name="name" label="Key name" />
        <Field
          name="rpm"
          label="Requests per minute"
          type="number"
          value={60}
          min={0}
          max={2147483647}
        />
      </ActionForm>
      {secrets.map((secret) => (
        <section className="secret" key={secret}>
          <h2>New key · shown once</h2>
          <code>{secret}</code>
          <button
            onClick={() =>
              setSecrets((old) => old.filter((value) => value !== secret))
            }
          >
            Dismiss key
          </button>
        </section>
      ))}
    </>
  );
};
