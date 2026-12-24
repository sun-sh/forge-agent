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
import { buildAffectedTestCommand } from '../verification/auto-verify.js';
import { diagnoseEditedFile } from '../verification/edit-diagnostics.js';
import { discoverAffectedTests } from '../verification/test-discovery.js';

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
}

/**
 * Combines:
 * 1. Zero-side-effect edit-time syntax diagnostics right after `write`/`edit` (Aider/Cursor pattern).
 * 2. Direct-mode engineering discipline prompt + 1-shot deterministic post-edit test evidence gate.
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

    pi.on('before_agent_start', (event) => {
      if (!deps.isControllerActive() && deps.isAgentMode() && deps.isDirectWorkflow()) {
        event.systemPromptOptions.sections['forge_direct_discipline'] =
          'ENGINEERING DISCIPLINE: When fixing a bug or regression in a Git repository, inspect recent file history (e.g. `git log -n 5 -p <file>`) if prior-version behavior is mentioned; after your final code edit, run focused existing tests (or `run_affected_tests`, preserving protected test files) and double-check exact error messages, warnings, and edge cases against the original request before finishing.';
      } else {
        delete event.systemPromptOptions.sections['forge_direct_discipline'];
      }
    });

    pi.on('tool_result', async (event) => {
      if (
        !deps.isRunning() ||
        !deps.isAgentMode() ||
        !deps.isTrusted() ||
        event.isError ||
        (event.toolName !== 'write' && event.toolName !== 'edit')
      )
        return;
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
      const extraPaths = (direct.artifacts ?? []).map((item) => item.path);
      const initial = evaluateDirectEvidence(entries, direct.id, builtins, [], extraPaths);
      if (!initial.editedCodeFiles.length) return;
      const affected = await discoverAffectedTests(deps.project, initial.editedCodeFiles);
      const evidence = evaluateDirectEvidence(
        entries,
        direct.id,
        builtins,
        affected,
        initial.editedCodeFiles,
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
