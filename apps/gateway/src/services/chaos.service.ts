import type { LLMProvider, ProviderName } from "../providers/provider.types.js";

export const readChaosProvider = (
  header: string | undefined,
  providers: readonly LLMProvider[],
): ProviderName | undefined => {
  const name = header?.match(/^fail-provider=([a-z]+)$/)?.[1];

  return providers.find((provider) => provider.name === name)?.name;
};

export const availableForRequest = (
  providers: readonly LLMProvider[],
  failedProvider: ProviderName | undefined,
): readonly LLMProvider[] =>
  failedProvider
    ? providers.filter((provider) => provider.name !== failedProvider)
    : providers;
