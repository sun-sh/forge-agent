import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';
import type { BudgetRuntime } from '../task/budget.js';
import type { TaskController, TaskState } from '../task/controller.js';
import { compareGit } from '../task/git.js';
import { directTestCommand } from '../task/direct-test-command.js';
import { classifyCommandReceipt } from '../task/review-evidence.js';
import { isVerified } from '../verification/pi-extension.js';
import {
  directEvidenceFollowupPrompt,
  directToolReceipt,
  pendingDirectTests,
  collectDirectReceipts,
  summarizeDirectReceipts,
  shouldNudgeDirectEvidence,
} from '../task/direct-evidence.js';
import type { InspectReadGuard } from '../task/inspect-guard.js';
import type { TaskProgress } from '../task/progress.js';
import { buildAffectedTestCommand } from '../verification/auto-verify.js';
import { diagnoseEditedFile } from '../verification/edit-diagnostics.js';
import { captureWorkspace } from '../verification/evidence.js';
import {
  discoverTestGroups,
  isCodeFilePath,
  isTestFilePath,
  rankedTestFiles,
} from '../verification/test-discovery.js';

export interface DirectEvidenceTracker {
  taskId?: string;
  // A later unrelated pass must not refresh an earlier target's workspace stamp.
  passes: Map<string, string | undefined>;
  anyShellRan: boolean;
  sawCodeEdit: boolean;
  initialDigest?: string;
}

export function createDirectEvidenceTracker(): DirectEvidenceTracker {
  return { passes: new Map(), anyShellRan: false, sawCodeEdit: false };
}

export function resetDirectEvidenceTracker(tracker: DirectEvidenceTracker, taskId?: string): void {
  tracker.taskId = taskId;
  tracker.passes.clear();
  tracker.anyShellRan = false;
  tracker.sawCodeEdit = false;
  tracker.initialDigest = undefined;
}

function builtinShellNames(tools: ReadonlyArray<{ name: string; sourceInfo: { source: string } }>) {
  return new Set(
    tools
      .filter(
        (tool) =>
          tool.sourceInfo.source === 'builtin' &&
          (tool.name === 'bash' || tool.name === 'powershell'),
      )
      .map((tool) => tool.name),
  );
}

/** Only borrow unfiltered, single-file Node checks with complete passing
 * case rows, unchanged protection and an independently current workspace. */
function verifiedNodeFiles(project: string, verification: TaskState['verification']) {
  if (!isVerified(verification) || !verification?.report) return [];
  const files: string[] = [];
  for (const check of verification.report.results) {
    const file = directTestCommand(check.command, project).wholeNodeFile;
    if (!file || check.outputPath || check.output.length > 80_000) continue;
    const receipt = classifyCommandReceipt(check.command, check.output, false, project);
    if (
      receipt.outcome === 'passed' &&
      receipt.node?.cases?.passed.size &&
      !receipt.node.someSkipped
    )
      files.push(file);
  }
  return files;
}

/** Both Pi's one-shot follow-up and final settlement use the same evidence rules. */
export async function collectWebDirectEvidence(
  project: string,
  task: TaskState,
  entries: Parameters<typeof collectDirectReceipts>[0],
  tools: Parameters<typeof builtinShellNames>[0],
  tracker?: DirectEvidenceTracker,
) {
  // Reuse the task's pre-execution baseline so existing user edits do not become
  // this task's files just because a shell command ran.
  const changes =
    task.changes ??
    (tracker?.anyShellRan && task.baseline?.available
      ? await compareGit(project, task.baseline).catch(() => undefined)
      : undefined);
  const extraPaths = [
    ...(task.artifacts ?? []).map((item) => item.path),
    ...(changes?.files.filter((file) => file.observed).map((file) => file.path) ?? []),
  ];
  const receipts = collectDirectReceipts(
    entries,
    task.id,
    builtinShellNames(tools),
    extraPaths,
    project,
  );
  const stalePassIds = new Set<string>();
  const unconfirmedPassIds = new Set<string>();
  const configured = verifiedNodeFiles(project, task.verification);
  let workspaceDigest: string | undefined;
  if (
    receipts.editedCodeFiles.length ||
    receipts.editedTestFiles.length ||
    receipts.runs.some((run) => run.unattributed)
  ) {
    const passes = receipts.runs.filter(
      (run) =>
        !run.historical && run.outcome === 'passed' && run.generation === receipts.generation,
    );
    if (configured.length || passes.some((run) => tracker?.passes.get(run.id)))
      workspaceDigest = (await captureWorkspace(project).catch(() => undefined))?.digest;
    for (const run of passes) {
      const digest = tracker?.passes.get(run.id);
      if (!digest || !workspaceDigest) unconfirmedPassIds.add(run.id);
      else if (digest !== workspaceDigest) stalePassIds.add(run.id);
    }
  }
  const { groups, incomplete } = await discoverTestGroups(project, receipts.editedCodeFiles);
  return summarizeDirectReceipts(receipts, rankedTestFiles(groups, 12), {
    groups,
    discoveryIncomplete: incomplete,
    configuredTests:
      workspaceDigest && workspaceDigest === task.verification?.evidence?.workspace.digest
        ? configured
        : [],
    stalePassIds,
    unconfirmedPassIds,
    workspaceDigest,
  });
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
  getBranch: () => Parameters<typeof collectDirectReceipts>[0];
  getTracker: () => DirectEvidenceTracker;
  getChecks: () => readonly { command: string }[];
}

/**
 * Combines two host checks for `direct` tasks:
 * 1. Zero-side-effect edit-time syntax diagnostics right after `write`/`edit` (0 tokens when syntax is valid).
 * 2. 1-shot deterministic post-edit test evidence gate on `agent_before_settle` (0 extra turns when tests already passed).
 */
export function createDirectEvidenceExtension(deps: DirectEvidenceExtensionDeps): ExtensionFactory {
  return (pi) => {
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
    });

    // Without a complete Git baseline, compare the directory before any shell
    // command with its state at failure time. Never infer an edited path.
    pi.on('tool_call', async (event) => {
      if (
        !deps.isRunning() ||
        !deps.isAgentMode() ||
        !deps.isTrusted() ||
        deps.isControllerActive() ||
        !deps.isDirectWorkflow()
      )
        return;
      const tracker = deps.getTracker();
      const task = deps.getTask();
      if (
        tracker.anyShellRan ||
        tracker.sawCodeEdit ||
        tracker.initialDigest ||
        (task?.baseline?.available && !task.baseline.truncated) ||
        ['answer', 'explore', 'verify'].includes(task?.kind ?? '')
      )
        return;
      if (
        event.toolName !== 'run_affected_tests' &&
        !builtinShellNames(pi.getAllTools()).has(event.toolName)
      )
        return;
      tracker.initialDigest = (await captureWorkspace(deps.project).catch(() => undefined))?.digest;
    });

    pi.on('tool_result', async (event) => {
      if (!deps.isRunning() || !deps.isAgentMode() || !deps.isTrusted()) return;

      const tracker = deps.getTracker();
      const isDirectActive = !deps.isControllerActive() && deps.isDirectWorkflow();

      if (event.toolName === 'write' || event.toolName === 'edit') {
        if (event.isError) return;
        const input = event.input as Record<string, unknown> | undefined;
        const targetPath = typeof input?.['path'] === 'string' ? input['path'] : undefined;
        if (!targetPath) return;
        if (isDirectActive && (isCodeFilePath(targetPath) || isTestFilePath(targetPath)))
          tracker.sawCodeEdit = true;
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

      const affectedTool = event.toolName === 'run_affected_tests';
      if (!affectedTool && !builtinShellNames(pi.getAllTools()).has(event.toolName)) return;
      tracker.anyShellRan = true;
      const text = extractResultText(event.content);
      const command = (event.input as { command?: unknown } | undefined)?.command;
      const receipt = directToolReceipt(
        affectedTool,
        command,
        text,
        Boolean(event.isError),
        event.details,
        event.structuredContent,
        deps.project,
      );
      if (!receipt) return;
      if (receipt.outcome === 'passed') {
        const stamp = await captureWorkspace(deps.project).catch(() => undefined);
        tracker.passes.set(event.toolCallId, stamp?.digest);
      }
      // A failing test before the first write can be a baseline reproduction,
      // or it can follow a shell edit. Record the observation on this receipt
      // so that subsequent edits and rechecks cannot change its meaning.
      if (receipt.outcome !== 'failed' || tracker.sawCodeEdit) return;
      const baseline = deps.getTask()?.baseline;
      const details = event.details && typeof event.details === 'object' ? event.details : {};
      const delta =
        baseline?.available && !baseline.truncated
          ? await compareGit(deps.project, baseline).catch(() => undefined)
          : undefined;
      if (!delta?.available || delta.truncated || delta.headChanged) {
        const unchanged =
          tracker.initialDigest &&
          tracker.initialDigest ===
            (await captureWorkspace(deps.project).catch(() => undefined))?.digest;
        return {
          details: unchanged
            ? { ...details, forgeDirectChange: null }
            : { ...details, forgeDirectUnattributed: true },
        };
      }
      const changed = delta.files.find(
        (file) => file.observed && (isCodeFilePath(file.path) || isTestFilePath(file.path)),
      );
      if (changed) tracker.sawCodeEdit = true;
      return { details: { ...details, forgeDirectChange: changed?.path ?? null } };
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
      const evidence = await collectWebDirectEvidence(
        deps.project,
        direct,
        deps.getBranch(),
        pi.getAllTools(),
        deps.getTracker(),
      );
      if (!shouldNudgeDirectEvidence(evidence)) return;
      // The existing trusted verification hook runs next. Avoid requesting
      // the same whole-file check twice. The plan alone never counts as a pass.
      if (
        (evidence.status === 'missing_after_edit' || evidence.status === 'partial_after_edit') &&
        !evidence.staleAfterPass &&
        !evidence.unconfirmedAfterPass &&
        evidence.testTargets?.some((target) => target.relation !== 'suggested')
      ) {
        const planned = new Set(
          deps
            .getChecks()
            .map(({ command }) => directTestCommand(command, deps.project).wholeNodeFile),
        );
        if (pendingDirectTests(evidence).every((test) => planned.has(test))) return;
      }
      deps.markNudged();
      const plan =
        evidence.status === 'failed_after_edit' || evidence.status === 'failure_unattributed'
          ? undefined
          : buildAffectedTestCommand(deps.project, pendingDirectTests(evidence));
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
