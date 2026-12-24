import type { IncomingMessage, ServerResponse } from 'node:http';
import { VERSION, type ModelRuntime, type SettingsManager } from '@earendil-works/pi-coding-agent';
import { type ModelThinkingLevel } from '@earendil-works/pi-ai';
import { MODEL_THINKING_LEVELS } from '@earendil-works/pi-ai/providers/model-schema';
import {
  budgetLimitsSchema,
  saveAgentSettings,
  type AgentSettings,
} from '../task/budget.js';
import { reviewBudgetProfileSchema } from '../task/review-budget.js';
import { body, HttpError, json } from './http.js';
import { modelCatalog, preferredThinkingLevel, settingsCatalog } from './model-catalog.js';
import { saveNetworkSettings, type NetworkSettings } from './network.js';
import type { CustomProviders } from './providers.js';

export interface SettingsRouteContext {
  root: string;
  home: string;
  settingsPath: string;
  modelRuntime: ModelRuntime;
  customProviders: CustomProviders;
  settingsManager: SettingsManager;
  network: { lastCheck?: unknown; diagnose(): Promise<unknown> };
  getNetworkSettings: () => NetworkSettings;
  setNetworkSettings: (next: NetworkSettings) => void;
  getAgentSettings: () => AgentSettings;
  setAgentSettings: (next: AgentSettings) => void;
  getSettingsWrite: () => Promise<void>;
  getOpeningCount: () => number;
  sessions: () => Iterable<any>;
  assertModelsIdle: () => void;
  mutateModels: <T>(work: () => Promise<T>) => Promise<T>;
  mutateResources: (
    project: string,
    scope: string,
    label: '技能' | '联网工具' | 'MCP',
    work: () => Promise<void>,
  ) => Promise<void>;
  updateSettings: <T>(work: () => T | Promise<T>) => Promise<T>;
  clearUiRequests: (session: any) => void;
  retireAgent: (agent: any) => Promise<void>;
  emit: (session: any, event: unknown) => void;
  sessionSnapshot: (session: any) => unknown;
}

/**
 * Handles `/api/providers/*`, `/api/settings*`, and `/api/network/check`.
 * Returns `true` if handled, `false` to fall through.
 */
export async function handleSettingsRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  ctx: SettingsRouteContext,
): Promise<boolean> {
  if (url.pathname === '/api/providers/custom' && request.method === 'GET') {
    json(response, 200, { providers: await ctx.customProviders.list() });
    return true;
  }
  const customProviderDelete = url.pathname.match(/^\/api\/providers\/custom\/([^/]+)$/);
  if (customProviderDelete && request.method === 'DELETE') {
    const input = await body(request);
    const removed = await ctx.mutateModels(async () => {
      const result = await ctx.customProviders.remove(
        decodeURIComponent(customProviderDelete[1]!),
        input.revision,
        ctx.assertModelsIdle,
      );
      for (const session of ctx.sessions()) {
        const previousAgent = session.session;
        if (previousAgent?.model?.provider !== result.id) continue;
        session.unsubscribe?.();
        session.unsubscribe = undefined;
        ctx.clearUiRequests(session);
        session.session = undefined;
        session.readOnly = true;
        await ctx.retireAgent(previousAgent);
        ctx.emit(session, { type: 'pforge_snapshot', snapshot: ctx.sessionSnapshot(session) });
      }
      return result;
    });
    json(response, 200, {
      ...removed,
      ...settingsCatalog(await modelCatalog(ctx.modelRuntime, ctx.customProviders)),
    });
    return true;
  }
  if (url.pathname === '/api/providers/custom' && request.method === 'POST') {
    const input = await body(request);
    const saved = await ctx.mutateModels(async () => {
      const result = await ctx.customProviders.save(input, ctx.assertModelsIdle);
      for (const session of ctx.sessions()) {
        const previousAgent = session.session;
        const previous = previousAgent?.model;
        if (previous?.provider !== result.id || !previousAgent) continue;
        const updated = ctx.modelRuntime.getModel(result.id, previous.id);
        let refreshed = false;
        if (updated)
          try {
            await previousAgent.setModel(updated, { persist: false });
            const level = preferredThinkingLevel(updated, previousAgent.thinkingLevel);
            if (level !== previousAgent.thinkingLevel)
              previousAgent.setThinkingLevel(level, { persist: false });
            refreshed = true;
          } catch {
            /* Keep the transcript readable if the updated model cannot be attached. */
          }
        if (!refreshed) {
          session.unsubscribe?.();
          session.unsubscribe = undefined;
          ctx.clearUiRequests(session);
          await ctx.retireAgent(previousAgent);
          session.session = undefined;
          session.readOnly = true;
        }
        ctx.emit(session, { type: 'pforge_snapshot', snapshot: ctx.sessionSnapshot(session) });
      }
      return result;
    });
    json(response, 200, {
      ...saved,
      ...settingsCatalog(await modelCatalog(ctx.modelRuntime, ctx.customProviders)),
    });
    return true;
  }
  if (url.pathname === '/api/providers/discover' && request.method === 'POST') {
    json(response, 200, await ctx.customProviders.discover(await body(request)));
    return true;
  }
  if (url.pathname === '/api/providers/test' && request.method === 'POST') {
    json(response, 200, await ctx.customProviders.test(await body(request)));
    return true;
  }
  if (url.pathname === '/api/settings/compaction' && request.method === 'POST') {
    const input = await body(request);
    if (typeof input.enabled !== 'boolean') throw new HttpError(400, 'enabled must be boolean');
    if (
      ctx.getOpeningCount() ||
      [...ctx.sessions()].some(
        (session) =>
          session.running || session.busy || session.task || session.session?.isCompacting,
      )
    )
      throw new HttpError(409, '请先等待所有会话空闲，再修改自动压缩设置');
    await ctx.updateSettings(() => ctx.settingsManager.setCompactionEnabled(input.enabled));
    for (const session of ctx.sessions()) {
      await session.settingsManager.reload();
      if (session.session)
        session.session.setAutoCompactionEnabled(
          session.settingsManager.getCompactionEnabled(),
        );
      ctx.emit(session, { type: 'pforge_snapshot', snapshot: ctx.sessionSnapshot(session) });
    }
    json(response, 200, { enabled: ctx.settingsManager.getCompactionEnabled() });
    return true;
  }
  if (url.pathname === '/api/settings' && request.method === 'GET') {
    await ctx.getSettingsWrite();
    await ctx.settingsManager.reload();
    const catalog = await modelCatalog(ctx.modelRuntime, ctx.customProviders);
    const global = ctx.settingsManager.getGlobalSettings();
    const key =
      global.defaultProvider && global.defaultModel
        ? global.defaultProvider + '/' + global.defaultModel
        : undefined;
    const selected =
      catalog.models.find((model: any) => model.key === key && model.available) ??
      catalog.models.find((model: any) => model.available);
    const agentSettings = ctx.getAgentSettings();
    json(response, 200, {
      ...settingsCatalog(catalog),
      model: selected?.key ?? null,
      thinkingLevel: selected
        ? preferredThinkingLevel(
            selected,
            global.modelThinkingLevels?.[selected.key] ??
              global.defaultThinkingLevel ??
              'medium',
          )
        : 'off',
      modelThinkingLevels: global.modelThinkingLevels ?? {},
      compaction: ctx.settingsManager.getCompactionSettings(
        selected ? { provider: selected.provider, id: selected.id } : undefined,
      ),
      budget: agentSettings.budget,
      reviewBudget: agentSettings.reviewBudget ?? 'standard',
      budgetValid: agentSettings.valid,
      budgetDiagnostic: agentSettings.diagnostic,
      settingsPath: ctx.settingsPath,
      piVersion: VERSION,
      network: { ...ctx.getNetworkSettings(), lastCheck: ctx.network.lastCheck },
    });
    return true;
  }
  if (url.pathname === '/api/settings/network' && request.method === 'POST') {
    const input = await body(request);
    if (
      typeof input.enabled !== 'boolean' ||
      Object.keys(input).some((key) => key !== 'enabled')
    )
      throw new HttpError(400, 'enabled 必须是布尔值，且不能含其他字段');
    await ctx.mutateResources(ctx.root, 'global', '联网工具', async () => {
      ctx.setNetworkSettings(await saveNetworkSettings(ctx.home, input));
    });
    json(response, 200, { ...ctx.getNetworkSettings(), lastCheck: ctx.network.lastCheck });
    return true;
  }
  if (url.pathname === '/api/network/check' && request.method === 'POST') {
    await body(request);
    json(response, 200, await ctx.network.diagnose());
    return true;
  }
  if (url.pathname === '/api/settings/budget' && request.method === 'POST') {
    const input = await body(request);
    ctx.assertModelsIdle();
    const parsed = budgetLimitsSchema.safeParse(input.budget);
    if (!parsed.success) throw new HttpError(400, '执行预算参数无效');
    const reviewBudget = reviewBudgetProfileSchema.safeParse(
      input.reviewBudget ?? ctx.getAgentSettings().reviewBudget ?? 'standard',
    );
    if (!reviewBudget.success) throw new HttpError(400, '审阅预算档位无效');
    await saveAgentSettings(ctx.home, { budget: parsed.data, reviewBudget: reviewBudget.data });
    ctx.setAgentSettings({ budget: parsed.data, reviewBudget: reviewBudget.data, valid: true });
    json(response, 200, { budget: parsed.data, reviewBudget: reviewBudget.data });
    return true;
  }
  if (url.pathname === '/api/settings' && request.method === 'POST') {
    const input = await body(request);
    const catalog = await modelCatalog(ctx.modelRuntime, ctx.customProviders);
    const selected = catalog.models.find(
      (model: any) => model.key === input.model && model.available,
    );
    if (typeof input.model !== 'string' || !selected) {
      json(response, 400, { error: 'model is not available' });
      return true;
    }
    if (
      input.thinkingLevel !== undefined &&
      (typeof input.thinkingLevel !== 'string' ||
        !MODEL_THINKING_LEVELS.includes(input.thinkingLevel as ModelThinkingLevel))
    )
      throw new HttpError(400, 'invalid thinking level');
    const level = await ctx.updateSettings(() => {
      const preferred =
        input.thinkingLevel ??
        ctx.settingsManager.getModelThinkingLevel(selected.provider, selected.id) ??
        ctx.settingsManager.getDefaultThinkingLevel() ??
        'medium';
      const effective = preferredThinkingLevel(selected, preferred);
      ctx.settingsManager.setDefaultModelAndProvider(selected.provider, selected.id);
      if (input.thinkingLevel !== undefined) {
        ctx.settingsManager.setModelThinkingLevel(selected.provider, selected.id, effective);
        if (selected.reasoning) ctx.settingsManager.setDefaultThinkingLevel(effective);
      }
      return effective;
    });
    json(response, 200, {
      model: selected.key,
      thinkingLevel: level,
      modelThinkingLevels: ctx.settingsManager.getAllModelThinkingLevels(),
    });
    return true;
  }
  return false;
}
