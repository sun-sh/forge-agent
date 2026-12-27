import { isAbsolute, relative } from 'node:path';
import { z } from 'zod';
import { directTestCommand } from './direct-test-command.js';
import { classifyCommandReceipt, sensitiveCommandEvidence } from './review-evidence.js';
import { isCodeFilePath } from '../verification/test-discovery.js';

interface BranchEntry {
  type: string;
  customType?: string;
  data?: unknown;
  message?: unknown;
}

export const directEvidenceStatusSchema = z.enum([
  'no_code_edits',
  'passed_after_edit',
  'failed_after_edit',
  'unmatched_after_edit',
  'zero_tests_after_edit',
  'missing_after_edit',
  'untested_no_affected',
]);

export const directTestEvidenceSchema = z
  .object({
    version: z.literal(1),
    status: directEvidenceStatusSchema,
    // Legacy receipts lack target information. Never backfill it from discovery alone.
    matchedTests: z.array(z.string().max(4096)).max(12).optional(),
    editedCodeFiles: z.array(z.string().max(4096)).max(50),
    affectedTests: z.array(z.string().max(4096)).max(12),
    testRunsAfterEdit: z.number().int().min(0).max(500),
    passedTestsAfterEdit: z.number().int().min(0).max(500),
    failedTestsAfterEdit: z.number().int().min(0).max(500),
    zeroTestsAfterEdit: z.number().int().min(0).max(500),
    lastTestOutcome: z.enum(['passed', 'failed', 'zero_tests', 'unknown']).optional(),
    lastFailedCommand: z.string().max(400).optional(),
    unresolvedFailedCommands: z.array(z.string().max(400)).max(12).optional(),
    staleAfterPass: z.boolean().optional(),
    unconfirmedAfterPass: z.boolean().optional(),
    workspaceDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();

export type DirectTestEvidence = z.infer<typeof directTestEvidenceSchema>;

export interface EvaluateDirectEvidenceOptions {
  projectRoot?: string;
  staleAfterLastPass?: boolean;
  stalePassIds?: ReadonlySet<string>;
  unconfirmedPassIds?: ReadonlySet<string>;
  workspaceDigest?: string;
}

interface TestRun {
  id: string;
  generation: number;
  historical: boolean;
  someSkipped: boolean;
  command: string;
  outcome: ReturnType<typeof classifyCommandReceipt>['outcome'];
}

/** The opt-in tool also reports exit zero for skipped tests. Read its runner summary. */
export function affectedTestReceipt(output: string, error: boolean, details?: unknown) {
  const metadata = details as { command?: unknown; passed?: boolean; runner?: unknown } | undefined;
  if (
    !error &&
    (metadata?.runner === null ||
      /^(No matching repository test files|Discovered related tests .*no supported test runner)/i.test(
        output,
      ))
  )
    return;
  const command =
    typeof metadata?.command === 'string'
      ? metadata.command
      : output.match(/^\[[\w-]+\] (.+) \(\d+ms, exit=-?\d+\)/)?.[1];
  const { outcome } = classifyCommandReceipt(
    command ?? 'run_affected_tests',
    output,
    error || metadata?.passed === false,
  );
  return { command: command ?? 'run_affected_tests', outcome };
}

function extractText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const record = part as Record<string, unknown>;
      return record['type'] === 'text' && typeof record['text'] === 'string' ? record['text'] : '';
    })
    .filter(Boolean)
    .join('\n');
}

function shellCommandFromArgs(args: unknown): string | undefined {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const cmd = (args as Record<string, unknown>)['command'];
  return typeof cmd === 'string' && cmd.trim() ? cmd.trim() : undefined;
}

function normalizeEditedPath(raw: string, projectRoot?: string): string {
  const trimmed = raw.trim();
  if (projectRoot && isAbsolute(trimmed)) {
    const rel = relative(projectRoot, trimmed).replaceAll('\\', '/');
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return rel.replace(/^\.\//, '');
  }
  return trimmed.replaceAll('\\', '/').replace(/^\.\//, '');
}

function pathFromArgs(args: unknown, projectRoot?: string): string | undefined {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const raw = (args as Record<string, unknown>)['path'];
  return typeof raw === 'string' && raw.trim() ? normalizeEditedPath(raw, projectRoot) : undefined;
}

// A recheck or explicit continuation has a new task ID. Follow only the
// adjacent resume chain on the selected branch, never a different prompt.
function directAttempts(entries: ReadonlyArray<BranchEntry>, taskId: string) {
  const blocks: Array<{ id: string; resumeOf?: string; start: number }> = [];
  for (const [start, entry] of entries.entries()) {
    if (entry.type !== 'custom' || entry.customType !== 'pforge.task') continue;
    const data = entry.data as { id?: string; resumeOf?: string } | undefined;
    if (data?.id && data.id !== blocks.at(-1)?.id)
      blocks.push({ id: data.id, resumeOf: data.resumeOf, start });
  }
  const current = blocks.findIndex((block) => block.id === taskId);
  if (current < 0) return [];
  let first = current;
  while (first > 0 && blocks[first]!.resumeOf === blocks[first - 1]!.id) first--;
  return entries.slice(blocks[first]!.start, blocks[current + 1]?.start);
}

function hasSkippedTests(output: string) {
  const plain = output.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
  return /(?:^|\n)(?:#|ℹ)\s*(?:skipped|todo)\s+[1-9]\d*\b|\b[1-9]\d*\s+(?:skipped|deselected|pending|todo)\b|\bskipped=[1-9]\d*\b/i.test(
    plain,
  );
}

/** Collect once before discovery, keeping commands out of persisted task data. */
export function collectDirectReceipts(
  entries: ReadonlyArray<BranchEntry>,
  taskId: string,
  builtinShellTools: ReadonlySet<string>,
  extraEditedFiles: ReadonlyArray<string>,
  projectRoot?: string,
) {
  const relevant = directAttempts(entries, taskId);
  let historical = false;
  const callMeta = new Map<string, { name: string; command?: string; path?: string }>();
  const editedSet = new Set<string>();
  const runs: TestRun[] = [];
  let generation = 0;

  for (const entry of relevant) {
    if (entry.type === 'custom' && entry.customType === 'pforge.task') {
      const marker = entry.data as { id?: string; directEvidence?: DirectTestEvidence } | undefined;
      historical = marker?.id !== taskId;
      if (historical && Array.isArray(marker?.directEvidence?.editedCodeFiles)) {
        for (const file of marker.directEvidence.editedCodeFiles) {
          if (typeof file === 'string' && isCodeFilePath(file)) editedSet.add(file);
        }
      }
      continue;
    }
    if (entry.type !== 'message' || !entry.message || typeof entry.message !== 'object') continue;
    const message = entry.message as Record<string, unknown>;
    if (message['role'] === 'assistant' && Array.isArray(message['content'])) {
      for (const block of message['content'] as Array<Record<string, unknown>>) {
        if (block?.['type'] !== 'toolCall') continue;
        const id = typeof block['id'] === 'string' ? block['id'] : '';
        const name = typeof block['name'] === 'string' ? block['name'] : '';
        if (!id || !name) continue;
        callMeta.set(id, {
          name,
          command: shellCommandFromArgs(block['arguments']),
          path: pathFromArgs(block['arguments'], projectRoot),
        });
      }
      continue;
    }
    if (message['role'] === 'toolResult') {
      const toolCallId = typeof message['toolCallId'] === 'string' ? message['toolCallId'] : '';
      const toolName =
        typeof message['toolName'] === 'string'
          ? message['toolName']
          : (callMeta.get(toolCallId)?.name ?? '');
      const isError = Boolean(message['isError']);
      const meta = callMeta.get(toolCallId);

      if ((toolName === 'write' || toolName === 'edit') && !isError && meta?.path) {
        if (isCodeFilePath(meta.path)) {
          // Drop pre-edit diagnostics only before the very first code change.
          // A prior attempt may already have changed code through the shell.
          if (!editedSet.size) runs.length = 0;
          editedSet.add(meta.path);
          generation++;
        }
        continue;
      }

      if (toolName !== 'run_affected_tests' && !builtinShellTools.has(toolName)) continue;
      const output = extractText(message['content']);
      const details = message['details'] as { forgeDirectChange?: unknown } | undefined;
      const receipt =
        toolName === 'run_affected_tests'
          ? affectedTestReceipt(output, isError, details)
          : meta?.command
            ? { command: meta.command, ...classifyCommandReceipt(meta.command, output, isError) }
            : undefined;
      if (!receipt || ('kind' in receipt && receipt.kind !== 'test')) continue;
      if (!editedSet.size && receipt.outcome === 'failed') {
        // Null means Git still matched the initial code at failure time.
        // Older receipts have no observation and keep the original fallback.
        const changed = details?.forgeDirectChange;
        if (changed === null) continue;
        if (typeof changed === 'string' && isCodeFilePath(changed)) editedSet.add(changed);
      }
      runs.push({
        id: toolCallId,
        generation,
        historical,
        someSkipped: hasSkippedTests(output),
        command: receipt.command,
        outcome: receipt.outcome,
      });
    }
  }

  for (const path of extraEditedFiles) {
    const normalized = normalizeEditedPath(path, projectRoot);
    if (isCodeFilePath(normalized)) editedSet.add(normalized);
  }

  return { editedCodeFiles: [...editedSet].sort().slice(0, 50), runs, generation, projectRoot };
}

export function summarizeDirectReceipts(
  { editedCodeFiles, runs, generation, projectRoot }: ReturnType<typeof collectDirectReceipts>,
  affectedTests: ReadonlyArray<string>,
  options: EvaluateDirectEvidenceOptions = {},
): DirectTestEvidence {
  const candidates = [...new Set(affectedTests)].slice(0, 12);
  const matched = new Set<string>();
  const unresolved = new Map<string, string>();
  let testRunsAfterEdit = 0;
  let passedTestsAfterEdit = 0;
  let failedTestsAfterEdit = 0;
  let zeroTestsAfterEdit = 0;
  let lastTestOutcome: DirectTestEvidence['lastTestOutcome'];
  let stale = false;
  let unconfirmed = false;

  for (const run of runs) {
    if (!editedCodeFiles.length) break;
    // Edits invalidate passes but cannot dismiss a post-edit failure.
    const current = !run.historical && run.generation === generation;
    if (current) {
      testRunsAfterEdit++;
      lastTestOutcome = run.outcome;
    }
    const { key, selects, multiple } = directTestCommand(run.command, projectRoot);
    if (run.outcome === 'failed') {
      if (current) failedTestsAfterEdit++;
      const safe = sensitiveCommandEvidence(run.command)
        ? '<redacted command>'
        : run.command.slice(0, 300);
      unresolved.delete(key);
      unresolved.set(key, safe);
    } else if (run.outcome === 'passed') {
      // An aggregate pass may be entirely from another file while the target
      // was skipped. Keep the command count, but don't attest to its targets.
      const ambiguous = multiple && run.someSkipped;
      if (!ambiguous) unresolved.delete(key);
      if (!current || options.staleAfterLastPass || options.stalePassIds?.has(run.id)) {
        stale = true;
        continue;
      }
      if (options.unconfirmedPassIds?.has(run.id)) {
        unconfirmed = true;
        continue;
      }
      passedTestsAfterEdit++;
      if (!ambiguous) for (const file of candidates) if (selects(file)) matched.add(file);
    } else if (current && run.outcome === 'zero_tests') {
      zeroTestsAfterEdit++;
    }
  }

  const unresolvedFailedCommands = [...unresolved.values()].slice(-12);
  const matchedTests = candidates.filter((file) => matched.has(file));
  const status = !editedCodeFiles.length
    ? 'no_code_edits'
    : unresolved.size
      ? 'failed_after_edit'
      : matchedTests.length || (passedTestsAfterEdit && !candidates.length)
        ? 'passed_after_edit'
        : passedTestsAfterEdit
          ? 'unmatched_after_edit'
          : zeroTestsAfterEdit
            ? 'zero_tests_after_edit'
            : candidates.length
              ? 'missing_after_edit'
              : 'untested_no_affected';

  return directTestEvidenceSchema.parse({
    version: 1,
    status,
    editedCodeFiles,
    affectedTests: candidates,
    matchedTests,
    testRunsAfterEdit,
    passedTestsAfterEdit,
    failedTestsAfterEdit,
    zeroTestsAfterEdit,
    ...(lastTestOutcome ? { lastTestOutcome } : {}),
    ...(unresolved.size
      ? { unresolvedFailedCommands, lastFailedCommand: unresolvedFailedCommands.at(-1) }
      : {}),
    ...(stale && status !== 'passed_after_edit' ? { staleAfterPass: true } : {}),
    ...(unconfirmed && status !== 'passed_after_edit' ? { unconfirmedAfterPass: true } : {}),
    ...(options.workspaceDigest && status === 'passed_after_edit'
      ? { workspaceDigest: options.workspaceDigest }
      : {}),
  });
}

export function evaluateDirectEvidence(
  entries: ReadonlyArray<BranchEntry>,
  taskId: string,
  builtinShellTools: ReadonlySet<string>,
  affectedTests: ReadonlyArray<string> = [],
  extraEditedFiles: ReadonlyArray<string> = [],
  projectRootOrOptions?: string | EvaluateDirectEvidenceOptions,
): DirectTestEvidence {
  const options =
    typeof projectRootOrOptions === 'string'
      ? { projectRoot: projectRootOrOptions }
      : projectRootOrOptions;
  return summarizeDirectReceipts(
    collectDirectReceipts(
      entries,
      taskId,
      builtinShellTools,
      extraEditedFiles,
      options?.projectRoot,
    ),
    affectedTests,
    options,
  );
}

/** Retain the original receipt. A later observation can only downgrade its freshness. */
export function refreshDirectEvidence(
  evidence: DirectTestEvidence,
  digest: string | undefined,
  invalidated = false,
): DirectTestEvidence {
  if (!evidence.workspaceDigest || evidence.staleAfterPass || evidence.unconfirmedAfterPass)
    return evidence;
  if (invalidated || (digest && digest !== evidence.workspaceDigest))
    return { ...evidence, staleAfterPass: true };
  if (!digest) return { ...evidence, unconfirmedAfterPass: true };
  return evidence;
}

export function needsDirectTestEvidence(evidence: DirectTestEvidence): boolean {
  return (
    Boolean(evidence.staleAfterPass || evidence.unconfirmedAfterPass) ||
    evidence.status === 'zero_tests_after_edit' ||
    evidence.status === 'unmatched_after_edit' ||
    evidence.status === 'missing_after_edit'
  );
}

export function shouldNudgeDirectEvidence(evidence: DirectTestEvidence): boolean {
  return evidence.status === 'failed_after_edit' || needsDirectTestEvidence(evidence);
}

export function directEvidenceFollowupPrompt(
  evidence: DirectTestEvidence,
  suggestedCommand?: string,
): string {
  const affectedLine = evidence.affectedTests.length
    ? `Discovered related test file(s): ${evidence.affectedTests.join(', ')}.`
    : '';
  const commandLine = suggestedCommand
    ? `Suggested targeted command: \`${suggestedCommand}\`.`
    : '';
  if (evidence.status === 'failed_after_edit') {
    return (
      `HOST DIRECT EVIDENCE GATE: A test failure after editing ${evidence.editedCodeFiles.join(', ')} remains unresolved` +
      (evidence.lastFailedCommand ? ` (\`${evidence.lastFailedCommand}\`)` : '') +
      `. Diagnose the failure, fix it and rerun the same failed target. Passing another command does not resolve it. ${affectedLine} ${commandLine}`
    ).trim();
  }
  if (evidence.status === 'zero_tests_after_edit') {
    return (
      `HOST DIRECT EVIDENCE GATE: Your post-edit test invocation ran 0 tests after editing ${evidence.editedCodeFiles.join(', ')}. ` +
      `${affectedLine} ${commandLine} Run focused existing tests or an in-memory reproduction against the exact original request before finishing. Preserve protected test files.`
    ).trim();
  }
  const reason = evidence.unconfirmedAfterPass
    ? 'The host could not confirm the workspace version for a passing test.'
    : evidence.staleAfterPass
      ? 'Previous passing results predate a workspace change.'
      : evidence.status === 'unmatched_after_edit'
        ? 'Tests passed, but no passing command explicitly selected a discovered related test.'
        : evidence.testRunsAfterEdit
          ? 'No recognizable passing test summary was recorded after the final edit.'
          : 'No tests were recorded after the final edit.';
  return (
    `HOST DIRECT EVIDENCE GATE: ${reason} Edited files: ${evidence.editedCodeFiles.join(', ')}. ` +
    `${affectedLine} ${commandLine} Run the most relevant existing test(s) and verify the exact behavior requested in the original issue (preserve protected test files) before finishing.`
  ).trim();
}
