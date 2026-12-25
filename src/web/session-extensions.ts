import { execFile } from 'node:child_process';
import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';
import type { BudgetRuntime } from '../task/budget.js';
import type { TaskController } from '../task/controller.js';
import {
  directEvidenceFollowupPrompt,
  evaluateDirectEvidence,
  shouldNudgeDirectEvidence,
} from '../task/direct-evidence.js';
import type { InspectReadGuard } from '../task/inspect-guard.js';
import type { TaskProgress } from '../task/progress.js';
import { classifyCommandReceipt } from '../task/review-evidence.js';
import { buildAffectedTestCommand } from '../verification/auto-verify.js';
import { diagnoseEditedFile } from '../verification/edit-diagnostics.js';
import { captureWorkspace } from '../verification/evidence.js';
import { discoverAffectedTests, isCodeFilePath } from '../verification/test-discovery.js';

export interface DirectEvidenceTracker {
  taskId?: string;
  initialDigest?: string;
  lastPassObserved: boolean;
  lastPassDigest?: string;
  anyShellRan: boolean;
  shellRanAfterLastPass: boolean;
}

export function createDirectEvidenceTracker(): DirectEvidenceTracker {
  return {
    lastPassObserved: false,
    anyShellRan: false,
    shellRanAfterLastPass: false,
  };
}

export function resetDirectEvidenceTracker(
  tracker: DirectEvidenceTracker,
  taskId?: string,
): void {
  tracker.taskId = taskId;
  tracker.initialDigest = undefined;
  tracker.lastPassObserved = false;
  tracker.lastPassDigest = undefined;
  tracker.anyShellRan = false;
  tracker.shellRanAfterLastPass = false;
}

function listGitDirtyCodePaths(project: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      'git',
      [
        '--no-pager',
        '--no-optional-locks',
        '-c',
        'core.hooksPath=',
        '-c',
        'core.fsmonitor=false',
        'status',
        '--porcelain',
        '-z',
        '--untracked-files=normal',
      ],
      {
        cwd: project,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 5_000,
        maxBuffer: 2_000_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' },
      },
      (error, stdout) => {
        if (error || !stdout) {
          resolve([]);
          return;
        }
        const entries = stdout.split('\0').filter(Boolean);
        const paths: string[] = [];
        for (let i = 0; i < entries.length; i++) {
          const item = entries[i]!;
          if (item.length < 4) continue;
          const status = item.slice(0, 2);
          const rel = item.slice(3).replaceAll('\\', '/').replace(/^\.\//, '');
          if (rel && isCodeFilePath(rel)) paths.push(rel);
          if (status[0] === 'R' || status[0] === 'C') i++;
        }
        resolve([...new Set(paths)].slice(0, 50));
      },
    );
  });
}

export async function evaluateDirectWorkspaceFreshness(
  project: string,
  tracker?: DirectEvidenceTracker,
): Promise<{ staleAfterLastPass: boolean; shellEditedCodePaths: string[] }> {
  if (!tracker) return { staleAfterLastPass: false, shellEditedCodePaths: [] };
  if (!tracker.lastPassObserved && !tracker.anyShellRan) {
    return { staleAfterLastPass: false, shellEditedCodePaths: [] };
  }
  const current = await captureWorkspace(project).catch(() => undefined);
  const currentDigest = current?.digest;
  let staleAfterLastPass = false;
  if (tracker.lastPassObserved) {
    if (tracker.lastPassDigest && currentDigest) {
      staleAfterLastPass = currentDigest !== tracker.lastPassDigest;
    } else if (tracker.shellRanAfterLastPass) {
      staleAfterLastPass = true;
    }
  }
  const workspaceChangedSinceStart =
    tracker.anyShellRan &&
    (!tracker.initialDigest || !currentDigest || currentDigest !== tracker.initialDigest);
  const shellEditedCodePaths = workspaceChangedSinceStart
    ? await listGitDirtyCodePaths(project)
    : [];
  return { staleAfterLastPass, shellEditedCodePaths };
}

function extractResultText(content: ReadonlyArray<{ type: string; text?: string }>): string {
  return content
    .map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

export interface DirectEvidenceExtensionDeps {
  project: string;
  isControllerActive: () => boolean;
  isRunning: () => boolean;
  isAgentMode: () => boolean;
  isDirectWorkflow: () => boolean;
  isTrusted: () => boolean;
  wasNudged: () => boolean;
  markNudged: () => void;
  getTask: () => TaskController['state'];
  getBranch: () => ReadonlyArray<{
    type: string;
    customType?: string;
    data?: unknown;
    message?: unknown;
  }>;
  getTracker: () => DirectEvidenceTracker;
}

/**
 * Combines zero-overhead deterministic guardrails for `direct` tasks:
 * 1. Zero-side-effect edit-time syntax diagnostics right after `write`/`edit` (0 tokens when syntax is valid).
 * 2. 1-shot deterministic post-edit test evidence gate on `agent_before_settle` (0 extra turns when tests already passed).
 */
export function createDirectEvidenceExtension(deps: DirectEvidenceExtensionDeps): ExtensionFactory {
  return (pi) => {
    const shellTools = () =>
      new Set(
        pi
          .getAllTools()
          .filter(
            (tool) =>
              tool.sourceInfo.source === 'builtin' &&
              (tool.name === 'bash' || tool.name === 'powershell'),
          )
          .map((tool) => tool.name),
      );

    pi.on('before_agent_start', async () => {
      if (
        !deps.isRunning() ||
        deps.isControllerActive() ||
        !deps.isAgentMode() ||
        !deps.isDirectWorkflow() ||
        !deps.isTrusted()
      )
        return;
      const tracker = deps.getTracker();
      const taskId = deps.getTask()?.id;
      if (tracker.taskId !== taskId) {
        resetDirectEvidenceTracker(tracker, taskId);
      }
      if (!tracker.initialDigest) {
        const stamp = await captureWorkspace(deps.project).catch(() => undefined);
        tracker.initialDigest = stamp?.digest;
      }
    });

    pi.on('tool_result', async (event) => {
      if (!deps.isRunning() || !deps.isAgentMode() || !deps.isTrusted()) return;

      const tracker = deps.getTracker();
      const isDirectActive = !deps.isControllerActive() && deps.isDirectWorkflow();

      if (event.toolName === 'write' || event.toolName === 'edit') {
        if (event.isError) return;
        if (isDirectActive) {
          tracker.lastPassObserved = false;
          tracker.lastPassDigest = undefined;
          tracker.shellRanAfterLastPass = false;
        }
        const input = event.input as Record<string, unknown> | undefined;
        const targetPath = typeof input?.['path'] === 'string' ? input['path'] : undefined;
        if (!targetPath) return;
        const diag = await diagnoseEditedFile(deps.project, targetPath);
        if (diag.ok || !diag.message) return;
        return {
          content: [
            ...event.content,
            {
              type: 'text' as const,
              text: `\n[Forge edit diagnostic (${diag.kind ?? 'syntax'}) — syntax error detected immediately after edit]\n${diag.message}`,
            },
          ],
        };
      }

      if (!isDirectActive) return;

      const builtins = shellTools();
      if (event.toolName === 'run_affected_tests') {
        const text = extractResultText(
          event.content as ReadonlyArray<{ type: string; text?: string }>,
        );
        const skipped =
          /No matching repository test files|no supported test runner/i.test(text);
        if (!skipped && !event.isError) {
          const stamp = await captureWorkspace(deps.project).catch(() => undefined);
          tracker.lastPassObserved = true;
          tracker.lastPassDigest = stamp?.digest;
          tracker.shellRanAfterLastPass = false;
        }
        return;
      }

      if (builtins.has(event.toolName)) {
        tracker.anyShellRan = true;
        const input = event.input as Record<string, unknown> | undefined;
        const command = typeof input?.['command'] === 'string' ? input['command'].trim() : '';
        const text = extractResultText(
          event.content as ReadonlyArray<{ type: string; text?: string }>,
        );
        const classification = command
          ? classifyCommandReceipt(command, text, Boolean(event.isError))
          : { kind: 'command' as const, outcome: 'unknown' as const };
        if (classification.kind === 'test' && classification.outcome === 'passed') {
          const stamp = await captureWorkspace(deps.project).catch(() => undefined);
          tracker.lastPassObserved = true;
          tracker.lastPassDigest = stamp?.digest;
          tracker.shellRanAfterLastPass = false;
        } else if (tracker.lastPassObserved && classification.kind !== 'test') {
          tracker.shellRanAfterLastPass = true;
        }
      }
    });

    pi.on('agent_before_settle', async (event) => {
      if (
        event.outcome !== 'completed' ||
        event.continue ||
        deps.isControllerActive() ||
        !deps.isRunning() ||
        !deps.isAgentMode() ||
        deps.wasNudged() ||
        !deps.isTrusted()
      )
        return;
      const direct = deps.getTask();
      if (
        !direct ||
        direct.workflow !== 'direct' ||
        ['answer', 'explore', 'verify'].includes(direct.kind ?? '')
      )
        return;
      const builtins = shellTools();
      const entries = deps.getBranch();
      const freshness = await evaluateDirectWorkspaceFreshness(deps.project, deps.getTracker());
      const extraPaths = [
        ...(direct.artifacts ?? []).map((item) => item.path),
        ...freshness.shellEditedCodePaths,
      ];
      const initial = evaluateDirectEvidence(entries, direct.id, builtins, [], extraPaths, {
        projectRoot: deps.project,
        staleAfterLastPass: freshness.staleAfterLastPass,
      });
      if (!initial.editedCodeFiles.length) return;
      const affected = await discoverAffectedTests(deps.project, initial.editedCodeFiles);
      const evidence = evaluateDirectEvidence(
        entries,
        direct.id,
        builtins,
        affected,
        initial.editedCodeFiles,
        {
          projectRoot: deps.project,
          staleAfterLastPass: freshness.staleAfterLastPass,
        },
      );
      if (!shouldNudgeDirectEvidence(evidence)) return;
      deps.markNudged();
      const plan = buildAffectedTestCommand(deps.project, affected);
      return {
        continue: true,
        entries: [
          {
            type: 'custom_message',
            customType: 'pforge.direct_evidence_gate',
            display: false,
            content: directEvidenceFollowupPrompt(evidence, plan?.command),
          },
        ],
      };
    });
  };
}

export interface BudgetGuardExtensionDeps {
  isRunning: () => boolean;
  isControllerActive: () => boolean;
  getTask: () => TaskController['state'];
  getProgress: () => TaskProgress | undefined;
  getInspectGuard: () => InspectReadGuard | undefined;
  getBudget: () => BudgetRuntime | undefined;
  getModelPricingKnown: () => boolean;
  cancelSubagents: () => Promise<void> | undefined;
}

/**
 * Enforces execution progress stall detection, inspect-phase read paging bounds,
 * and five-dimensional execution budget limits.
 */
export function createBudgetGuardExtension(deps: BudgetGuardExtensionDeps): ExtensionFactory {
  return (pi) => {
    pi.on('tool_result', (event, ctx) => {
      if (!deps.isRunning()) return;
      const progress = deps.getProgress();
      const task = deps.getTask();
      const notice = progress?.observe(event, task?.phase);
      if (progress?.snapshot().status === 'stalled') ctx.abort();
      const inspectGuard = deps.getInspectGuard();
      const inspectUpdate =
        deps.isControllerActive() && task?.phase === 'inspect' && inspectGuard
          ? inspectGuard.afterToolResult(
              event.toolName,
              event.input,
              event.content as ReadonlyArray<{ type: string; text?: string }>,
              task.id,
            )
          : {};
      const combinedNotice = [notice, inspectUpdate.notice].filter(Boolean).join('\n');
      if (inspectUpdate.content || combinedNotice)
        return {
          content: [
            ...((inspectUpdate.content as typeof event.content) ?? event.content),
            ...(combinedNotice
              ? [{ type: 'text' as const, text: '\n[Forge progress notice] ' + combinedNotice }]
              : []),
          ],
        };
    });

    pi.on('before_agent_start', (_event, ctx) => {
      const budget = deps.getBudget();
      if (!budget) return;
      budget.setAbort(() => {
        ctx.abort();
        void deps.cancelSubagents();
      });
      try {
        budget.check();
      } catch {
        ctx.abort();
      }
    });

    pi.on('turn_start', (_event, ctx) => {
      const budget = deps.getBudget();
      if (!budget || budget.recordModelTurn()) return;
      ctx.abort();
    });

    pi.on('tool_call', (event) => {
      const progress = deps.getProgress()?.snapshot();
      if (progress?.status === 'stalled')
        return { block: true, terminate: true, reason: progress.reason! };
      const task = deps.getTask();
      const inspectGuard = deps.getInspectGuard();
      if (deps.isControllerActive() && task?.phase === 'inspect' && inspectGuard) {
        const blocked = inspectGuard.beforeToolCall(event.toolName, event.input, task.id);
        if (blocked) return blocked;
      }
      const budget = deps.getBudget();
      if (!budget || budget.recordToolCall()) return;
      return {
        block: true,
        terminate: true,
        reason: budget.exceededReason ?? '任务预算已用尽',
      };
    });

    pi.on('message_end', (event, ctx) => {
      const budget = deps.getBudget();
      const message = event.message as any;
      if (!budget || message.role !== 'assistant' || !message.usage) return;
      if (!budget.recordUsage(message.usage, deps.getModelPricingKnown())) ctx.abort();
    });

    pi.on('agent_settled', () => deps.getBudget()?.setAbort(undefined));
  };
}
