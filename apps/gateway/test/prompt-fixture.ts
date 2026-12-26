import type {
  IdentityStore,
  PromptTemplateStore,
  StoredPrompt,
  StoredPromptVersion,
  StoredPromptProduction,
} from "@tomato/database";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { generateKey } from "../src/services/api-keys.service.js";
import { createHttpClient } from "./http.js";

export const promptFixture = () => {
  const teamId = "12345678-1234-4234-8234-123456789abc";
  const otherId = "22345678-1234-4234-8234-123456789abc";
  const key = generateKey();
  const admin = "synthetic-admin-key-longer-than-thirty-two-characters";
  const rows = new Map<string, StoredPrompt>();
  const versions = new Map<string, StoredPromptVersion[]>();
  const production = new Map<string, StoredPromptProduction>();
  const history = new Map<
    string,
    {
      revision: number;
      version: number;
      previousVersion: number | null;
      changedAt: Date;
    }[]
  >();
  const prompts: PromptTemplateStore = {
    create: async (team, input) => {
      const id = `${team}:${input.name}`;
      const old = rows.get(id);

      if (old) return old.template === input.template ? old : "conflict";

      const row = { teamId: team, ...input, createdAt: new Date() };

      rows.set(id, row);
      versions.set(id, [{ ...row, version: 1 }]);
      production.set(id, {
        ...row,
        version: 1,
        revision: 1,
        updatedAt: row.createdAt,
      });
      history.set(id, [
        {
          version: 1,
          revision: 1,
          previousVersion: null,
          changedAt: row.createdAt,
        },
      ]);

      return row;
    },

    get: async (team, name) => rows.get(`${team}:${name}`),
    addVersion: async (team, name, expected, template) => {
      const saved = versions.get(`${team}:${name}`);

      if (!saved) return undefined;
      if (saved.at(-1)!.version !== expected) return "conflict";

      const row = {
        teamId: team,
        name,
        template,
        createdAt: new Date(),
        version: expected + 1,
      };

      saved.push(row);

      return row;
    },

    getVersion: async (team, name, version) =>
      versions.get(`${team}:${name}`)?.find((row) => row.version === version),
    listVersions: async (team, name, after = 0) => ({
      items: (versions.get(`${team}:${name}`) ?? [])
        .filter((row) => row.version > after)
        .map(({ version, createdAt }) => ({ version, createdAt })),
      next: null,
    }),
    getProduction: async (team, name) => production.get(`${team}:${name}`),
    setProduction: async (team, name, input) => {
      const id = `${team}:${name}`;
      const current = production.get(id);

      if (!current) return undefined;

      if (current.revision !== input.expectedRevision) return "conflict";

      const target = versions
        .get(id)
        ?.find((row) => row.version === input.version);

      if (!target) return undefined;

      if (target.version === current.version) return current;

      const changed = {
        ...target,
        revision: current.revision + 1,
        updatedAt: new Date(),
      };

      production.set(id, changed);
      history.get(id)!.push({
        version: changed.version,
        revision: changed.revision,
        previousVersion: current.version,
        changedAt: changed.updatedAt,
      });

      return changed;
    },

    listPromotions: async (team, name, after = 0) => ({
      items: (history.get(`${team}:${name}`) ?? []).filter(
        (row) => row.revision > after,
      ),
      next: null,
    }),
    list: async (team) => ({
      items: [...rows.values()]
        .filter((row) => row.teamId === team)
        .map(({ name, createdAt }) => ({ name, createdAt })),
      next: null,
    }),
  };
  const identity = {
    authenticate: async (digest: string) =>
      digest === key.digest ? { teamId, keyId: teamId, rpm: 60 } : undefined,
  } as IdentityStore;
  const client = createHttpClient(
    buildApp(
      readConfig({ ADMIN_API_KEY: admin, LOG_LEVEL: "silent" }),
      identity,
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      prompts,
    ),
  );
  const author = (template: string, team = teamId) =>
    client.request({
      url: `/api/admin/teams/${team}/prompts`,
      method: "POST",
      headers: { authorization: `Bearer ${admin}` },
      payload: { name: "refund", template },
    });
  const render = (variables: unknown, extra = {}) =>
    client.request({
      url: "/v1/prompts/refund/render",
      method: "POST",
      headers: { authorization: `Bearer ${key.apiKey}` },
      payload: { variables, ...extra },
    });

  const version = (template: string, expectedLatestVersion = 1) =>
    client.request({
      url: `/api/admin/teams/${teamId}/prompts/refund/versions`,
      method: "POST",
      headers: { authorization: `Bearer ${admin}` },
      payload: { template, expectedLatestVersion },
    });

  const promote = (version: number, expectedRevision: number, team = teamId) =>
    client.request({
      url: `/api/admin/teams/${team}/prompts/refund/production`,
      method: "PUT",
      headers: { authorization: `Bearer ${admin}` },
      payload: { version, expectedRevision },
    });

  return {
    client,
    author,
    render,
    version,
    promote,
    prompts,
    admin,
    teamId,
    otherId,
    key,
  };
};
