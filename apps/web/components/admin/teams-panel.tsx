"use client";
import { useState } from "react";
import type { AdminApi } from "./api";
import { ActionForm, Field } from "./action-form";

export const TeamsPanel = ({
  api,
  select,
}: {
  api: AdminApi;
  select: (id: string) => void;
}) => {
  const [teams, setTeams] = useState<
    { id: string; name: string; active: boolean }[]
  >([]);
  const [after, setAfter] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [createdTeam, setCreatedTeam] = useState("");
  const [error, setError] = useState("");

  return (
    <div className="teams-grid">
      <ActionForm
        title="Team directory"
        label="Load teams"
        successMessage="Teams loaded."
        submit={async () => {
          const data = await api("teams");
          setTeams(data.items as typeof teams);
          setAfter(data.next as string | null);
        }}
      >
        <p>Select a team to manage its limits and policies.</p>
      </ActionForm>
      <section className="panel directory">
        <p role="status">{error}</p>
        <div className="rows">
          {teams.length ? (
            teams.map((team) => (
              <button
                className="team-row"
                key={team.id}
                onClick={() => select(team.id)}
              >
                <span>
                  {team.name}
                  <small>{team.id}</small>
                </span>
                <span
                  className="outcome"
                  data-status={team.active ? "success" : "inactive"}
                >
                  {team.active ? "Active" : "Inactive"}
                </span>
              </button>
            ))
          ) : (
            <p>No teams loaded. Connect and load your teams.</p>
          )}
        </div>
        {after && (
          <button
            onClick={async () => {
              try {
                const data = await api(`teams?after=${after}`);
                setTeams([...teams, ...(data.items as typeof teams)]);
                setAfter(data.next as string | null);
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
    </div>
  );
};
