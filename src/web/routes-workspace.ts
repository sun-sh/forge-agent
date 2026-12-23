import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  VERSION,
  type ModelRuntime,
  type ProjectTrustStore,
  type SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { loadConfig } from '../config.js';
import { CommandExecutionError, executeCommand } from '../tools/command.js';
import { body, HttpError, json, requireDirectory } from './http.js';
import { modelAvailability, modelCatalog, settingsCatalog, trustView } from './model-catalog.js';
import type { CustomProviders } from './providers.js';

const MAX_DIRECTORY_ENTRIES = 500;

export interface WorkspaceRouteDeps {
  root: string;
  home: string;
  sessionRoot: string;
  managedRoot: string;
  trustStore: ProjectTrustStore;
  settingsManager: SettingsManager;
  modelRuntime: ModelRuntime;
  customProviders: CustomProviders;
  executions: { acquire(project: string, kind: 'terminal'): Promise<{ signal: AbortSignal; release(): void }> };
  mcpProject(input: string | null | undefined): Promise<{ project: string }>;
  listProjectFiles(project: string, query: string): Promise<unknown>;
  readProjectFile(project: string, path: string): Promise<unknown>;
  refreshProjectEvidence(project: string, reason: string): Promise<void>;
  mutateModels<T>(work: () => Promise<T>): Promise<T>;
}

/**
 * Handles /api/files, /api/files/content, /api/terminal, /api/config,
 * /api/directories, /api/models, /api/models/refresh, and /api/credentials.
 */
export async function handleWorkspaceRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  deps: WorkspaceRouteDeps,
): Promise<boolean> {
  if (url.pathname === '/api/files' && request.method === 'GET') {
    const { project } = await deps.mcpProject(url.searchParams.get('project'));
    if (!trustView(deps.trustStore, deps.settingsManager, project).trusted)
      throw new HttpError(403, '请先信任项目后引用项目文件');
    json(response, 200, {
      project,
      files: await deps.listProjectFiles(project, url.searchParams.get('q') ?? ''),
    });
    return true;
  }
  if (url.pathname === '/api/files/content' && request.method === 'GET') {
    const { project } = await deps.mcpProject(url.searchParams.get('project'));
    if (!trustView(deps.trustStore, deps.settingsManager, project).trusted)
      throw new HttpError(403, '请先信任项目后查看项目文件');
    const path = url.searchParams.get('path');
    if (!path) throw new HttpError(400, 'path is required');
    const file = await deps.readProjectFile(project, path);
    if (!file) throw new HttpError(404, '文件不存在、过大、包含二进制内容或不允许预览');
    json(response, 200, file);
    return true;
  }
  if (url.pathname === '/api/terminal' && request.method === 'POST') {
    const input = await body(request);
    const { project } = await deps.mcpProject(input.project);
    if (!trustView(deps.trustStore, deps.settingsManager, project).trusted)
      throw new HttpError(403, '请先信任项目后使用终端');
    if (
      typeof input.command !== 'string' ||
      !input.command.trim() ||
      input.command.length > 10000
    )
      throw new HttpError(400, 'command must be 1–10000 characters');
    const lease = await deps.executions.acquire(project, 'terminal');
    const timeoutMs =
      typeof input.timeoutMs === 'number' && Number.isInteger(input.timeoutMs)
        ? Math.min(120000, Math.max(1000, input.timeoutMs))
        : 30000;
    const outputDir = join(deps.home, 'terminal');
    let result;
    try {
      result = await executeCommand({
        command: input.command,
        cwd: project,
        timeoutMs,
        maxOutputBytes: 256000,
        signal: lease.signal,
        outputDir,
        outputId: randomBytes(12).toString('hex'),
      });
    } catch (error) {
      if (error instanceof CommandExecutionError) result = error.result;
      else throw error;
    } finally {
      try {
        await deps.refreshProjectEvidence(
          project,
          '项目终端已执行命令，旧验证和审阅需要重新确认。',
        );
      } finally {
        lease.release();
      }
    }
    json(response, 200, { ok: result.exitCode === 0 && !result.failure, result });
    return true;
  }
  if (url.pathname === '/api/config' && request.method === 'GET') {
    const requestedProject = url.searchParams.get('project');
    const project = await requireDirectory(requestedProject ?? deps.root);
    const loaded = loadConfig(project);
    const displayProject = requestedProject ? resolve(requestedProject) : deps.root;
    json(response, 200, {
      cwd: displayProject,
      verify: loaded.config.verify,
      verifyRetries: loaded.config.verifyRetries,
      protect: loaded.config.protect,
      configSources: loaded.sources,
      configWarnings: loaded.warnings,
      piVersion: VERSION,
      managedProjectsRoot: deps.managedRoot,
      sessionRoot: deps.sessionRoot,
    });
    return true;
  }
  if (url.pathname === '/api/directories' && request.method === 'GET') {
    const target = await requireDirectory(
      url.searchParams.get('path') ?? (existsSync(deps.managedRoot) ? deps.managedRoot : homedir()),
    );
    const parent = dirname(target);
    const entries = await readdir(target, { withFileTypes: true });
    const directories = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .slice(0, MAX_DIRECTORY_ENTRIES)
      .map((entry) => ({ name: entry.name, path: join(target, entry.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    json(response, 200, {
      path: target,
      parent,
      directories,
      truncated: entries.length > MAX_DIRECTORY_ENTRIES,
    });
    return true;
  }
  if (url.pathname === '/api/models' && request.method === 'GET') {
    json(response, 200, await modelCatalog(deps.modelRuntime, deps.customProviders));
    return true;
  }
  if (url.pathname === '/api/models/refresh' && request.method === 'POST') {
    const result = await deps.mutateModels(async () => {
      const { configuredProviders } = await modelAvailability(
        deps.modelRuntime,
        deps.customProviders,
      );
      return deps.modelRuntime.refresh({
        providers: [...configuredProviders],
        allowNetwork: true,
        force: true,
        signal: AbortSignal.timeout(20_000),
      });
    });
    json(response, 200, {
      ...settingsCatalog(await modelCatalog(deps.modelRuntime, deps.customProviders)),
      errors: [...result.errors].map(([provider, error]) => ({
        provider,
        error: error.message,
      })),
    });
    return true;
  }
  if (url.pathname === '/api/credentials' && request.method === 'GET') {
    const credentials = await deps.modelRuntime.listCredentials();
    const catalog = await modelCatalog(deps.modelRuntime, deps.customProviders);
    json(response, 200, {
      credentials: credentials.map((item) => ({ provider: item.providerId, type: item.type })),
      ...settingsCatalog(catalog),
    });
    return true;
  }
  if (url.pathname === '/api/credentials' && request.method === 'POST') {
    const input = await body(request);
    if (
      typeof input.provider !== 'string' ||
      typeof input.apiKey !== 'string' ||
      !input.apiKey.trim()
    ) {
      json(response, 400, { error: 'provider and apiKey are required' });
      return true;
    }
    if (!deps.modelRuntime.getProvider(input.provider)) {
      json(response, 400, { error: 'unknown provider: ' + input.provider });
      return true;
    }
    await deps.mutateModels(() =>
      deps.modelRuntime.login(input.provider, 'api_key', {
        prompt: async () => input.apiKey.trim(),
        notify: () => {},
      }),
    );
    json(response, 200, settingsCatalog(await modelCatalog(deps.modelRuntime, deps.customProviders)));
    return true;
  }
  if (url.pathname === '/api/credentials' && request.method === 'DELETE') {
    const provider = url.searchParams.get('provider');
    if (!provider) {
      json(response, 400, { error: 'provider is required' });
      return true;
    }
    if (!deps.modelRuntime.getProvider(provider)) {
      json(response, 400, { error: 'unknown provider: ' + provider });
      return true;
    }
    await deps.mutateModels(() => deps.modelRuntime.logout(provider));
    json(response, 200, settingsCatalog(await modelCatalog(deps.modelRuntime, deps.customProviders)));
    return true;
  }
  return false;
}
