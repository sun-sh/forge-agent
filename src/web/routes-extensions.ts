import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ModelRuntime,
  ProjectTrustStore,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { sameDirectory } from '../project-identity.js';
import { body, HttpError, json } from './http.js';
import type { McpControlPlane } from './mcp.js';
import {
  MEMORY_LAYERS,
  MemoryError,
  memoryQuery,
  memoryRevision,
  type MemoryLayer,
  type MemoryStore,
} from './memory.js';
import { trustView } from './model-catalog.js';
import type { SkillsControl } from './skills.js';

export interface ExtensionsRouteContext {
  skillsControl: SkillsControl;
  mcpControl: McpControlPlane;
  memoryStore: MemoryStore;
  trustStore: ProjectTrustStore;
  settingsManager: SettingsManager;
  modelRuntime: ModelRuntime;
  sessions: Map<string, any>;
  mcpProject: (value: unknown) => Promise<{ project: string }>;
  memoryProject: (value: unknown) => Promise<{ project: string }>;
  mcpSnapshot: (project: string) => Promise<unknown>;
  sessionsForProject: (project: string, scope?: string) => Promise<any[]>;
  assertMcpIdle: () => void;
  assertMemoryIdle: (scope: MemoryLayer, project: string, sessionId?: string) => Promise<void>;
  mutateResources: (
    project: string,
    scope: string,
    label: '技能' | '联网工具' | 'MCP',
    work: () => Promise<void>,
  ) => Promise<void>;
  mutateMcp: (project: string, scope: string, work: () => Promise<any>) => Promise<any>;
  emitMcpChanged: (project: string, scope: string) => Promise<void>;
  emitMemoryChanged: (project: string, scope: MemoryLayer) => Promise<void>;
  flushMcpReloads: () => Promise<void>;
  historyWritable: (session: any) => void;
  isMcpBusy: () => boolean;
  isMcpTestOverloaded: () => boolean;
  isShuttingDown: () => boolean;
  incMcpOperations: () => void;
  decMcpOperations: () => void;
  isMemoryMutation: () => boolean;
  setMemoryMutation: (value: boolean) => void;
  setLockedSession: (session: any) => void;
}

/**
 * Handles `/api/skills*`, `/api/mcp*`, and `/api/memory*`.
 * Returns `true` if handled, `false` to fall through.
 */
export async function handleExtensionsRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  ctx: ExtensionsRouteContext,
): Promise<boolean> {
  if (url.pathname === '/api/skills' && request.method === 'GET') {
    const { project } = await ctx.mcpProject(url.searchParams.get('project'));
    json(
      response,
      200,
      await ctx.skillsControl.snapshot(
        project,
        trustView(ctx.trustStore, ctx.settingsManager, project).trusted,
      ),
    );
    return true;
  }
  if (url.pathname === '/api/skills/content' && request.method === 'GET') {
    const { project } = await ctx.mcpProject(url.searchParams.get('project'));
    json(
      response,
      200,
      await ctx.skillsControl.content(
        project,
        trustView(ctx.trustStore, ctx.settingsManager, project).trusted,
        url.searchParams.get('id'),
      ),
    );
    return true;
  }
  const skillsAction = url.pathname.match(
    /^\/api\/skills\/(toggle|sources|remove-source|refresh)$/,
  );
  if (skillsAction && request.method === 'POST') {
    const input = await body(request),
      { project } = await ctx.mcpProject(input.project);
    if (input.scope !== 'global' && input.scope !== 'project')
      throw new HttpError(400, 'scope must be global or project');
    await ctx.mutateResources(project, input.scope, '技能', async () => {
      const trusted = trustView(ctx.trustStore, ctx.settingsManager, project).trusted;
      if (skillsAction[1] === 'toggle') await ctx.skillsControl.toggle(project, trusted, input);
      else if (skillsAction[1] === 'sources')
        await ctx.skillsControl.addSource(project, trusted, input);
      else if (skillsAction[1] === 'remove-source')
        await ctx.skillsControl.removeSource(project, trusted, input);
    });
    json(response, 200, {
      snapshot: await ctx.skillsControl.snapshot(
        project,
        trustView(ctx.trustStore, ctx.settingsManager, project).trusted,
      ),
    });
    return true;
  }
  if (url.pathname === '/api/mcp/runtime' && request.method === 'GET') {
    const { project } = await ctx.mcpProject(url.searchParams.get('project'));
    const live = await Promise.all(
      (await ctx.sessionsForProject(project)).map(async (session) => {
        const view = session.mcpRuntime?.snapshot();
        return {
          id: session.id,
          title: session.manager.getSessionName() ?? session.title,
          running: session.running,
          mode: session.mode,
          readOnly: session.readOnly,
          supported: !!session.session && !!view?.supported,
          checkedAt: view?.checkedAt,
          refreshing: view?.refreshing,
          servers: view?.servers ?? [],
          tools: await ctx.mcpControl.liveTools(
            project,
            trustView(ctx.trustStore, ctx.settingsManager, project).trusted,
            view?.tools ?? [],
          ),
        };
      }),
    );
    json(response, 200, { sessions: live });
    return true;
  }
  const authAction = url.pathname.match(
    /^\/api\/mcp\/auth\/([a-f0-9]{32})(?:\/(cancel|redirect))?$/,
  );
  if (authAction) {
    const id = authAction[1]!;
    if (!authAction[2] && request.method === 'GET') {
      json(response, 200, ctx.mcpControl.auth(id));
      return true;
    }
    if (authAction[2] === 'cancel' && request.method === 'POST') {
      ctx.mcpControl.cancelAuth(id);
      json(response, 200, ctx.mcpControl.auth(id));
      return true;
    }
    if (authAction[2] === 'redirect' && request.method === 'POST') {
      const input = await body(request);
      ctx.mcpControl.redirectAuth(id, input.url);
      json(response, 200, { ok: true });
      return true;
    }
  }
  const mcpTools = url.pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/tools$/);
  if (mcpTools && request.method === 'POST') {
    const input = await body(request);
    const { project } = await ctx.mcpProject(input.project);
    if (input.scope !== 'global' && input.scope !== 'project')
      throw new HttpError(400, 'scope must be global or project');
    json(
      response,
      200,
      await ctx.mutateMcp(project, input.scope, () =>
        ctx.mcpControl.updateTools(
          {
            project,
            scope: input.scope,
            name: decodeURIComponent(mcpTools[1]!),
            revision: input.revision,
            changes: input.changes,
          },
          ctx.assertMcpIdle,
        ),
      ),
    );
    return true;
  }
  const mcpReconnect = url.pathname.match(
    /^\/api\/mcp\/sessions\/([a-f0-9]+)\/servers\/([A-Za-z0-9_-]+)\/reconnect$/,
  );
  if (mcpReconnect && request.method === 'POST') {
    const session = ctx.sessions.get(mcpReconnect[1]!);
    if (!session || !session.session || !session.mcpRuntime?.available())
      throw new HttpError(404, '此会话未加载内置 MCP');
    if (session.running || session.busy || session.task || ctx.isMcpBusy())
      throw new HttpError(409, '请先等待会话或服务操作结束后再重连');
    session.busy = true;
    ctx.setLockedSession(session);
    let failed = false;
    await session.mcpRuntime.run('reconnect ' + mcpReconnect[2], {
      notify: (_message: string, level: string) => {
        if (level === 'error') failed = true;
      },
    });
    session.modePolicy.apply(session.session);
    session.mcpRuntime.refresh();
    if (failed) throw new HttpError(409, '重连未成功，请查看会话连接状态并检查服务配置');
    json(response, 200, { ok: true });
    return true;
  }
  const mcpLogin = url.pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/(login|logout)$/);
  if (mcpLogin && request.method === 'POST') {
    const input = await body(request);
    const { project } = await ctx.mcpProject(input.project);
    if (input.scope !== 'global' && input.scope !== 'project')
      throw new HttpError(400, 'scope must be global or project');
    if (ctx.isMcpBusy() || ctx.isShuttingDown())
      throw new HttpError(409, 'MCP 服务正在更新或测试，请稍后重试');
    ctx.incMcpOperations();
    try {
      const auth = await ctx.mcpControl.startAuth(
        {
          project,
          scope: input.scope,
          name: decodeURIComponent(mcpLogin[1]!),
          revision: input.revision,
        },
        trustView(ctx.trustStore, ctx.settingsManager, project).trusted,
        ctx.modelRuntime,
        mcpLogin[2] as 'login' | 'logout',
      );
      void auth.done
        .finally(async () => {
          ctx.decMcpOperations();
          if (!ctx.isShuttingDown() && ctx.mcpControl.auth(auth.view.id).state === 'succeeded') {
            for (const session of await ctx.sessionsForProject(project, input.scope))
              session.mcpReloadPending = true;
            await ctx.flushMcpReloads();
            await ctx.emitMcpChanged(project, input.scope);
          }
        })
        .catch(() => {});
      json(response, 202, auth.view);
    } catch (error) {
      ctx.decMcpOperations();
      throw error;
    }
    return true;
  }
  if (
    (url.pathname === '/api/mcp' || url.pathname === '/api/mcp/servers') &&
    request.method === 'GET'
  ) {
    const { project } = await ctx.mcpProject(url.searchParams.get('project'));
    json(response, 200, await ctx.mcpSnapshot(project));
    return true;
  }
  if (url.pathname === '/api/mcp/servers' && request.method === 'POST') {
    const input = await body(request);
    const { project } = await ctx.mcpProject(input.project);
    if (input.scope !== 'global' && input.scope !== 'project')
      throw new HttpError(400, 'scope must be global or project');
    if (input.config === undefined) throw new HttpError(400, 'config is required');
    const saved = await ctx.mutateMcp(project, input.scope, () =>
      ctx.mcpControl.save(
        {
          project,
          scope: input.scope,
          name: input.name,
          config: input.config,
          override: input.override === true,
          revision: input.revision,
        },
        ctx.assertMcpIdle,
      ),
    );
    json(response, 200, saved);
    return true;
  }
  const mcpAction = url.pathname.match(/^\/api\/mcp\/servers\/([^/]+)\/(toggle|test)$/);
  if (mcpAction && request.method === 'POST') {
    const name = decodeURIComponent(mcpAction[1]!);
    const input = await body(request);
    const { project } = await ctx.mcpProject(input.project);
    const scope =
      input.scope === 'project' ? 'project' : input.scope === 'global' ? 'global' : undefined;
    if (!scope) throw new HttpError(400, 'scope must be global or project');
    if (mcpAction[2] === 'test') {
      if (ctx.isMcpTestOverloaded() || ctx.isShuttingDown())
        throw new HttpError(409, 'MCP 服务正在更新或测试，请稍后重试');
      ctx.incMcpOperations();
      try {
        const result = await ctx.mcpControl.test(
          { project, scope, name, config: input.config, revision: input.revision },
          trustView(ctx.trustStore, ctx.settingsManager, project).trusted,
          ctx.modelRuntime,
        );
        json(response, 200, result);
      } finally {
        ctx.decMcpOperations();
        void ctx.flushMcpReloads();
      }
      return true;
    }
    if (typeof input.enabled !== 'boolean') throw new HttpError(400, 'enabled must be boolean');
    const changed = await ctx.mutateMcp(project, scope, () =>
      ctx.mcpControl.toggle(
        { project, scope, name, enabled: input.enabled, revision: input.revision },
        ctx.assertMcpIdle,
      ),
    );
    json(response, 200, changed);
    return true;
  }
  const mcpDelete = url.pathname.match(/^\/api\/mcp\/servers\/([^/]+)$/);
  if (mcpDelete && request.method === 'DELETE') {
    const projectValue = url.searchParams.get('project');
    const { project } = await ctx.mcpProject(projectValue);
    const scope = url.searchParams.get('scope');
    if (scope !== 'global' && scope !== 'project')
      throw new HttpError(400, 'scope must be global or project');
    const result = await ctx.mutateMcp(project, scope, () =>
      ctx.mcpControl.remove(
        {
          project,
          scope,
          name: decodeURIComponent(mcpDelete[1]!),
          revision: url.searchParams.get('revision') ?? undefined,
        },
        ctx.assertMcpIdle,
      ),
    );
    json(response, 200, result);
    return true;
  }
  if (url.pathname === '/api/memory' && request.method === 'GET') {
    if (url.searchParams.get('scope') === 'global' && !url.searchParams.has('project')) {
      const global = await ctx.memoryStore.global();
      json(response, 200, { global, revisions: { global: memoryRevision(global) } });
      return true;
    }
    const { project } = await ctx.memoryProject(url.searchParams.get('project'));
    const sessionId = url.searchParams.get('session');
    let manager: SessionManager | undefined;
    if (sessionId) {
      const session = ctx.sessions.get(sessionId);
      if (!session || !(await sameDirectory(session.project, project)))
        throw new HttpError(404, '会话不存在或不属于当前项目');
      manager = session.manager;
    }
    const snapshot = await ctx.memoryStore.snapshot(project, manager);
    const prompt = manager
      ? await ctx.memoryStore.promptPlan(
          project,
          manager,
          memoryQuery(
            manager,
            sessionId ? ctx.sessions.get(sessionId)?.controller.state : undefined,
          ),
        )
      : undefined;
    json(response, 200, {
      ...snapshot,
      revisions: {
        global: memoryRevision(snapshot.global),
        project: memoryRevision(snapshot.project),
        session: memoryRevision(snapshot.session),
      },
      candidates: manager ? await ctx.memoryStore.candidateViews(project, manager) : [],
      ...(prompt ? { promptBudget: prompt.layers } : {}),
    });
    return true;
  }
  if (url.pathname === '/api/memory' && request.method === 'POST') {
    const input = await body(request);
    const { project } = await ctx.memoryProject(input.project);
    if (!MEMORY_LAYERS.includes(input.layer as MemoryLayer))
      throw new MemoryError(400, '记忆层级无效');
    const layer = input.layer as MemoryLayer;
    const sessionId = typeof input.session === 'string' ? input.session : undefined;
    const target = sessionId ? ctx.sessions.get(sessionId) : undefined;
    if (layer === 'session' && !target) throw new MemoryError(404, '当前会话不存在或尚未打开');
    if (target && !(await sameDirectory(target.project, project)))
      throw new MemoryError(409, '会话不属于当前项目');
    if (layer === 'session' && target?.readOnly)
      throw new MemoryError(409, '当前会话只读，选择可用模型或恢复项目后才能修改会话记忆');
    if (ctx.isMemoryMutation()) throw new HttpError(409, '记忆正在更新，请稍后重试');
    ctx.setMemoryMutation(true);
    try {
      await ctx.assertMemoryIdle(layer, project, layer === 'session' ? sessionId : undefined);
      const previous =
        layer === 'global'
          ? await ctx.memoryStore.global()
          : layer === 'project'
            ? await ctx.memoryStore.project(project)
            : ctx.memoryStore.session(target!.manager);
      if (input.revision !== undefined && input.revision !== memoryRevision(previous))
        throw new MemoryError(409, '记忆已被其他操作更新，请刷新后保存');
      const document = await ctx.memoryStore.replace(layer, input.items, project, target?.manager);
      await ctx.emitMemoryChanged(project, layer);
      const memory = await ctx.memoryStore.snapshot(project, target?.manager);
      const prompt = target?.manager
        ? await ctx.memoryStore.promptPlan(
            project,
            target.manager,
            memoryQuery(target.manager, target.controller.state),
          )
        : undefined;
      json(response, 200, {
        document,
        revision: memoryRevision(document),
        memory: { ...memory, ...(prompt ? { promptBudget: prompt.layers } : {}) },
      });
    } finally {
      ctx.setMemoryMutation(false);
    }
    return true;
  }
  if (url.pathname === '/api/memory/candidates' && request.method === 'POST') {
    const input = await body(request),
      session = ctx.sessions.get(input.session);
    if (!session || session.readOnly) throw new MemoryError(404, '请先打开可编辑的会话');
    if (ctx.isMemoryMutation()) throw new HttpError(409, '记忆正在更新');
    ctx.setMemoryMutation(true);
    try {
      await ctx.assertMemoryIdle('project', session.project);
      ctx.historyWritable(session);
      if (input.action === 'propose')
        await ctx.memoryStore.propose(session.project, session.manager, input.candidate);
      else if (['accept', 'reject'].includes(input.action) && typeof input.id === 'string')
        await ctx.memoryStore.resolveCandidate(
          session.project,
          session.manager,
          input.id,
          input.action,
          input.revision,
        );
      else throw new MemoryError(400, '无效的候选操作');
      await ctx.emitMemoryChanged(session.project, 'project');
      json(response, 200, {
        candidates: await ctx.memoryStore.candidateViews(session.project, session.manager),
      });
    } finally {
      ctx.setMemoryMutation(false);
    }
    return true;
  }
  return false;
}
