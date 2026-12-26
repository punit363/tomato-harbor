import type { CacheSettings, CacheSettingsView } from "@tomato/contracts";

export interface CacheSettingsStore {
  get: (teamId: string) => Promise<CacheSettingsView | undefined>;
  configure: (
    teamId: string,
    expectedRevision: number,
    settings: CacheSettings,
  ) => Promise<CacheSettingsView | undefined>;
}

export class CacheSettingsError extends Error {
  constructor(
    readonly code:
      | "invalid_cache_settings"
      | "cache_settings_revision_conflict"
      | "cache_settings_unavailable",
  ) {
    super(code);
    this.name = "CacheSettingsError";
  }
}
