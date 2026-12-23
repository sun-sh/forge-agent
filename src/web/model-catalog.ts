import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
  type ModelThinkingLevel,
} from '@earendil-works/pi-ai';
import { MODEL_THINKING_LEVELS } from '@earendil-works/pi-ai/providers/model-schema';
import {
  hasTrustRequiringProjectResources,
  type ModelRuntime,
  type ProjectTrustStore,
  type SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type { CustomProviders } from './providers.js';

export function modelKey(model: any) {
  return model.provider + '/' + model.id;
}

export function thinkingLevels(model: any): ModelThinkingLevel[] {
  return getSupportedThinkingLevels(model) as ModelThinkingLevel[];
}

export function preferredThinkingLevel(model: any, requested: unknown): ModelThinkingLevel {
  return clampThinkingLevel(
    model,
    typeof requested === 'string' ? (requested as ModelThinkingLevel) : 'off',
  ) as ModelThinkingLevel;
}

export function safeThinkingLevelMap(model: any) {
  if (!model?.thinkingLevelMap || typeof model.thinkingLevelMap !== 'object') return undefined;
  const result: Record<string, string | null> = {};
  for (const level of MODEL_THINKING_LEVELS) {
    const value = model.thinkingLevelMap[level];
    if (value === null || typeof value === 'string') result[level] = value;
  }
  return Object.keys(result).length ? result : undefined;
}

export function serializeModel(model: any, provider: any, available: Set<string>) {
  const cost =
    model.cost && typeof model.cost === 'object'
      ? {
          input: typeof model.cost.input === 'number' ? model.cost.input : 0,
          output: typeof model.cost.output === 'number' ? model.cost.output : 0,
          cacheRead: typeof model.cost.cacheRead === 'number' ? model.cost.cacheRead : 0,
          cacheWrite: typeof model.cost.cacheWrite === 'number' ? model.cost.cacheWrite : 0,
        }
      : undefined;
  return {
    key: modelKey(model),
    provider: model.provider,
    providerName: provider?.name ?? model.provider,
    providerBaseUrl: provider?.baseUrl,
    id: model.id,
    name: model.name || model.id,
    api: model.api,
    input: Array.isArray(model.input) ? [...model.input] : ['text'],
    reasoning: Boolean(model.reasoning),
    thinkingLevels: thinkingLevels(model),
    thinkingLevelMap: safeThinkingLevelMap(model),
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    promptCache: Boolean(model.promptCache),
    cost,
    available: available.has(modelKey(model)),
  };
}

export function authView(runtime: ModelRuntime, providerId: string) {
  try {
    const auth = runtime.getProviderAuthStatus(providerId);
    return { configured: Boolean(auth.configured), source: auth.source, label: auth.label };
  } catch {
    return { configured: false };
  }
}

export async function modelAvailability(runtime: ModelRuntime, configuration: CustomProviders) {
  const [availableModels, credentials, declaredProviders] = await Promise.all([
    runtime.getAvailable(),
    runtime.listCredentials(),
    configuration.configuredProviderIds(),
  ]);
  // Pi can discover credentials inherited from the launching application. The
  // Web client only offers providers the user saved or explicitly configured.
  // A models.json entry may still intentionally resolve its key from the environment.
  const configuredProviders = new Set([
    ...declaredProviders,
    ...credentials.map((item) => item.providerId),
    ...runtime.getRegisteredProviderIds(),
  ]);
  return {
    availableModels: availableModels.filter((model) => configuredProviders.has(model.provider)),
    credentials,
    configuredProviders,
  };
}

export async function modelCatalog(runtime: ModelRuntime, configuration: CustomProviders) {
  const { availableModels, credentials, configuredProviders } = await modelAvailability(
    runtime,
    configuration,
  );
  const available = new Set(availableModels.map(modelKey));
  const credentialProviders = new Set(credentials.map((item) => item.providerId));
  const providers = runtime
    .getProviders()
    .map((provider: any) => {
      const auth = authView(runtime, provider.id);
      const models = runtime
        .getModels(provider.id)
        .map((model: any) => serializeModel(model, provider, available));
      return {
        id: provider.id,
        name: provider.name || provider.id,
        baseUrl: provider.baseUrl,
        auth: {
          ...auth,
          configured: configuredProviders.has(provider.id) && auth.configured,
          hasCredential: credentialProviders.has(provider.id),
        },
        models,
        availableModelCount: models.filter((model: any) => model.available).length,
      };
    })
    .filter(
      (provider) =>
        provider.models.length > 0 || provider.auth.configured || provider.auth.hasCredential,
    );
  return { providers, models: providers.flatMap((provider) => provider.models) };
}

export function settingsCatalog(catalog: Awaited<ReturnType<typeof modelCatalog>>) {
  return {
    providers: catalog.providers.map(({ models, ...provider }) => ({
      ...provider,
      modelCount: models.length,
    })),
    models: catalog.models.filter((model) => model.available),
    allModelCount: catalog.models.length,
    unavailableModelCount: catalog.models.filter((model) => !model.available).length,
  };
}

export function trustView(store: ProjectTrustStore, settings: SettingsManager, project: string) {
  const decision = store.get(project);
  const defaultTrust = settings.getDefaultProjectTrust();
  const requiresTrust = hasTrustRequiringProjectResources(project);
  const trusted =
    decision ?? (defaultTrust === 'always' || (defaultTrust !== 'never' && !requiresTrust));
  return { trusted, decision, requiresTrust, defaultTrust };
}
