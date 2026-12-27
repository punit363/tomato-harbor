"use client";
import { useEffect, useState } from "react";
import type { AdminApi } from "./api";
import { ActionForm, Field } from "./action-form";

type TeamsPage = {
  items: { id: string; name: string; active: boolean }[];
  next: string | null;
};

export const TeamsPanel = ({
  api,
  select,
  autoLoad = false,
}: {
  api: AdminApi;
  select: (id: string) => void;
  autoLoad?: boolean;
}) => {
  const [page, setPage] = useState<TeamsPage>();
  const [secret, setSecret] = useState("");
  const [createdTeam, setCreatedTeam] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!autoLoad) return;

    let ignore = false;

    void api("teams")
      .then((data) => {
        if (!ignore) setPage(data as unknown as TeamsPage);
      })
      .catch(() => {
        if (!ignore) setError("Teams could not be loaded. Try Load teams.");
      });

    return () => {
      ignore = true;
    };
  }, [api, autoLoad]);

  return (
    <>
      <ActionForm
        title="Teams"
        label="Load teams"
        submit={async () => {
          setError("");
          setPage((await api("teams")) as unknown as TeamsPage);
        }}
      >
        <p>Select a team to manage its limits and policies.</p>
      </ActionForm>
      <section className="panel">
        <p role="status">{error}</p>
        <div className="rows">
          {page?.items.length ? (
            page.items.map((team) => (
              <button
                className="team-row"
                key={team.id}
                onClick={() => select(team.id)}
              >
                <span>
                  {team.name}
                  <small>{team.id}</small>
                </span>
                <span>{team.active ? "Active" : "Inactive"}</span>
              </button>
            ))
          ) : (
            <p>
              {page
                ? "No teams found."
                : autoLoad
                  ? error
                    ? "No teams loaded."
                    : "Loading teams…"
                  : "No teams loaded. Connect and load your teams."}
            </p>
          )}
        </div>
        {page?.next && (
          <button
            onClick={async () => {
              try {
                const data = (await api(
                  `teams?after=${page.next}`,
                )) as unknown as TeamsPage;

                setPage({
                  items: [...page.items, ...data.items],
                  next: data.next,
                });
              } catch {
                setError("Could not load more teams.");
              }
            }}
          >
            Load more teams
          </button>
        )}
      </section>
      <ActionForm
        title="Create team"
        label="Create team and key"
        submit={async (data) => {
          if (secret)
            throw new Error("Save and dismiss the existing key first.");

          const result = await api("teams", "POST", {
            name: data.get("name"),
            rpm: Number(data.get("rpm")),
          });
          setSecret(String(result.api_key));
          setCreatedTeam(String(result.teamId));
        }}
      >
        <Field name="name" label="Team name" />
        <Field
          name="rpm"
          label="Default key requests per minute"
          type="number"
          value={60}
          min={0}
          max={2147483647}
        />
      </ActionForm>
      {secret && (
        <section className="secret">
          <h2>Copy your new API key</h2>
          <p>This key is shown once. Store it securely before dismissing.</p>
          <code>{secret}</code>
          <button
            onClick={() => {
              setSecret("");
              select(createdTeam);
            }}
          >
            I saved the key · manage team
          </button>
        </section>
      )}
    </>
  );
};
