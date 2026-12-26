import type { SemanticCacheStore } from "@tomato/database";

export const startSemanticCacheCleanup = (store: SemanticCacheStore) => {
  let active = false;
  const timer = setInterval(() => {
    if (active) return;

    active = true;
    void store
      .pruneExpired()
      .catch(() => undefined)
      .finally(() => {
        active = false;
      });
  }, 60000);

  timer.unref();

  return { close: () => clearInterval(timer) };
};
