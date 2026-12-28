import { isAbsolute, relative } from 'node:path';
import { z } from 'zod';
import { directTestCommand } from './direct-test-command.js';
import {
  classifyCommandReceipt,
  sensitiveCommandEvidence,
  toolReceiptStatus,
} from './review-evidence.js';
import {
  groupTestCandidates,
  isCodeFilePath,
  isTestFilePath,
  type AffectedTestGroup,
} from '../verification/test-discovery.js';
import type { NodeTestReport } from './node-test-report.js';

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
  'failure_unattributed',
  'partial_after_edit',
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
    configuredTests: z.array(z.string().max(4096)).max(12).optional(),
    editedCodeFiles: z.array(z.string().max(4096)).max(50),
    editedTestFiles: z.array(z.string().max(4096)).max(50).optional(),
    testTargets: z
      .array(
        z
          .object({
            source: z.string().max(4096),
            test: z.string().max(4096),
            relation: z.enum(['edited', 'paired', 'imported', 'suggested']),
          })
          .strict(),
      )
      .max(12)
      .optional(),
    discoveryIncomplete: z.boolean().optional(),
    failedCasesUnconfirmed: z.boolean().optional(),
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
  groups?: readonly AffectedTestGroup[];
  discoveryIncomplete?: boolean;
  configuredTests?: readonly string[];
}

interface TestRun {
  id: string;
  generation: number;
  historical?: { id: string; unresolved?: ReadonlySet<string> };
  someSkipped: boolean;
  cases?: NodeTestReport['cases'];
  unattributed?: boolean;
  command: string;
  outcome: ReturnType<typeof classifyCommandReceipt>['outcome'];
}

/** The opt-in tool also reports exit zero for skipped tests. Read its runner summary. */
export function affectedTestReceipt(
  output: string,
  error: boolean,
  details?: unknown,
  projectRoot?: string,
) {
  const metadata = details as
    { command?: unknown; passed?: boolean; runner?: unknown; exitCode?: unknown } | undefined;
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
  const { outcome, node } = classifyCommandReceipt(
    command ?? 'run_affected_tests',
    output,
    error ||
      metadata?.passed === false ||
      (typeof metadata?.exitCode === 'number' && metadata.exitCode !== 0) ||
      /^\[[\w-]+\] .+ \(\d+ms, exit=-?[1-9]\d*\)/.test(output),
    projectRoot,
  );
  return { command: command ?? 'run_affected_tests', outcome, node };
}

/** The Pi message and the live tool event can expose different levels of
 * detail. Never upgrade partial output or override a native exit status. */
export function directToolReceipt(
  affectedTool: boolean,
  command: unknown,
  output: string,
  error: boolean,
  details: unknown,
  structuredContent: unknown,
  projectRoot?: string,
) {
  const { failed, truncated } = toolReceiptStatus(error, output, details, structuredContent);
  const receipt = affectedTool
    ? affectedTestReceipt(output, failed, details, projectRoot)
    : typeof command === 'string'
      ? { command, ...classifyCommandReceipt(command, output, failed, projectRoot) }
      : undefined;
  if (!receipt || ('kind' in receipt && receipt.kind !== 'test')) return;
  if (!truncated) return receipt;
  return {
    ...receipt,
    node: undefined,
    outcome: receipt.outcome === 'failed' ? ('failed' as const) : ('unknown' as const),
  };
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
  // All receipts of an earlier attempt reference its final observation.
  // A replay has no live tracker for that attempt's workspace versions.
  let historical: TestRun['historical'];
  const callMeta = new Map<string, { name: string; command?: string; path?: string }>();
  const editedSet = new Set<string>();
  const testSet = new Set<string>();
  function recordEdit(file: string) {
    if (isCodeFilePath(file)) editedSet.add(file);
    else if (isTestFilePath(file)) testSet.add(file);
  }
  const runs: TestRun[] = [];
  let generation = 0;

  for (const entry of relevant) {
    if (entry.type === 'custom' && entry.customType === 'pforge.task') {
      const marker = entry.data as { id?: string; directEvidence?: DirectTestEvidence } | undefined;
      if (marker?.id && marker.id !== historical?.id)
        historical = marker.id === taskId ? undefined : { id: marker.id };
      if (historical && marker?.directEvidence) {
        const saved = marker.directEvidence;
        if (
          (saved.staleAfterPass || saved.unconfirmedAfterPass) &&
          Array.isArray(saved.unresolvedFailedCommands)
        )
          historical.unresolved = new Set(saved.unresolvedFailedCommands);
        for (const files of [
          marker.directEvidence.editedCodeFiles,
          marker.directEvidence.editedTestFiles,
        ])
          if (Array.isArray(files))
            for (const file of files) if (typeof file === 'string') recordEdit(file);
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
        if (isCodeFilePath(meta.path) || isTestFilePath(meta.path)) {
          // Legacy receipts lack a baseline observation. Preserve failures
          // already marked as unattributable instead of guessing a baseline.
          if (!editedSet.size && !testSet.size && !runs.some((run) => run.unattributed))
            runs.length = 0;
          recordEdit(meta.path);
          generation++;
        }
        continue;
      }

      if (toolName !== 'run_affected_tests' && !builtinShellTools.has(toolName)) continue;
      const output = extractText(message['content']);
      const details = message['details'] as
        { forgeDirectChange?: unknown; forgeDirectUnattributed?: unknown } | undefined;
      const receipt = directToolReceipt(
        toolName === 'run_affected_tests',
        meta?.command,
        output,
        isError,
        details,
        message['structuredContent'],
        projectRoot,
      );
      if (!receipt) continue;
      if (!editedSet.size && !testSet.size && receipt.outcome === 'failed') {
        // Null means Git still matched the initial code at failure time.
        // Older receipts have no observation and keep the original fallback.
        const changed = details?.forgeDirectChange;
        if (changed === null) continue;
        if (typeof changed === 'string') recordEdit(changed);
      }
      runs.push({
        id: toolCallId,
        generation,
        historical,
        someSkipped: receipt.node?.someSkipped ?? hasSkippedTests(output),
        cases: receipt.node?.cases,
        unattributed: details?.forgeDirectUnattributed === true,
        command: receipt.command,
        outcome: receipt.outcome,
      });
    }
  }

  for (const path of extraEditedFiles) {
    const normalized = normalizeEditedPath(path, projectRoot);
    recordEdit(normalized);
  }

  return {
    editedCodeFiles: [...editedSet].sort().slice(0, 50),
    editsTruncated: editedSet.size > 50 || testSet.size > 50,
    editedTestFiles: [...testSet].sort().slice(0, 50),
    runs,
    generation,
    projectRoot,
  };
}

export function summarizeDirectReceipts(
  {
    editedCodeFiles,
    editedTestFiles,
    editsTruncated,
    runs,
    generation,
    projectRoot,
  }: ReturnType<typeof collectDirectReceipts>,
  affectedTests: ReadonlyArray<string>,
  options: EvaluateDirectEvidenceOptions = {},
): DirectTestEvidence {
  // A single explicit candidate list is also used by existing callers.
  // The Web adapter always supplies the per-source discovery results.
  const groups =
    options.groups ??
    (editedCodeFiles.length > 1 ? groupTestCandidates(editedCodeFiles, affectedTests) : []);
  const targets = [
    ...editedTestFiles.map((source) => ({ source, tests: [source], relation: 'edited' as const })),
    ...groups,
  ];
  const candidates = [
    ...new Set([...editedTestFiles, ...affectedTests, ...groups.flatMap((group) => group.tests)]),
  ];
  const confirmable = targets.length
    ? new Set(
        targets
          .filter((target) => target.relation !== 'suggested')
          .flatMap((target) => target.tests),
      )
    : new Set(candidates);
  const hasEdits = Boolean(editedCodeFiles.length || editedTestFiles.length);
  const uncertain = runs.some((run) => run.unattributed);
  const matched = new Set<string>();
  const unresolved = new Map<
    string,
    {
      command: string;
      names: Set<string>;
      unidentified: boolean;
      unattributed: boolean;
      missed?: boolean;
    }
  >();
  let testRunsAfterEdit = 0;
  let passedTestsAfterEdit = 0;
  let failedTestsAfterEdit = 0;
  let zeroTestsAfterEdit = 0;
  let lastTestOutcome: DirectTestEvidence['lastTestOutcome'];
  let stale = false;
  let unconfirmed = false;

  for (const run of runs) {
    if (!hasEdits && !uncertain) break;
    // Edits invalidate passes but cannot dismiss a post-edit failure.
    const current = !run.historical && run.generation === generation;
    if (current) {
      testRunsAfterEdit++;
      lastTestOutcome = run.outcome;
    }
    const { key, selects, multiple, filtered } = directTestCommand(run.command, projectRoot);
    const previous = unresolved.get(key);
    if (run.outcome === 'failed') {
      if (current) failedTestsAfterEdit++;
      const safe = sensitiveCommandEvidence(run.command)
        ? '<redacted command>'
        : run.command.slice(0, 300);
      const names = previous?.names ?? new Set<string>();
      for (const name of run.cases?.failed ?? []) names.add(name);
      unresolved.delete(key);
      unresolved.set(key, {
        command: safe,
        names,
        unidentified: Boolean(previous?.unidentified || !run.cases?.failed.size),
        unattributed: Boolean(run.unattributed && (previous?.unattributed ?? true)),
      });
    } else if (run.outcome === 'passed') {
      // Do not promote a stale or unconfirmed rerun to a successful repair
      // just because its raw tool result now belongs to an older attempt.
      if (previous && run.historical?.unresolved?.has(previous.command)) {
        stale = true;
        continue;
      }
      // An aggregate pass may be entirely from another file while the target
      // was skipped. Keep the command count, but don't attest to its targets.
      const ambiguous = (multiple && run.someSkipped) || (filtered && !run.cases);
      const missed =
        previous &&
        ((run.someSkipped && previous.unidentified) ||
          [...previous.names].some((name) => !run.cases?.passed.has(name)));
      if (previous && (ambiguous || missed)) previous.missed = true;
      if (current && (options.staleAfterLastPass || options.stalePassIds?.has(run.id))) {
        stale = true;
        continue;
      }
      if (current && options.unconfirmedPassIds?.has(run.id)) {
        unconfirmed = true;
        continue;
      }
      if (!ambiguous && !missed) unresolved.delete(key);
      if (!current) {
        stale = true;
        continue;
      }
      passedTestsAfterEdit++;
      if (!ambiguous && !missed)
        for (const file of confirmable) if (selects(file)) matched.add(file);
    } else {
      if (previous) previous.missed = true;
      if (current && run.outcome === 'zero_tests') zeroTestsAfterEdit++;
    }
  }

  const failures = [...unresolved.values()];
  const unresolvedFailedCommands = failures.slice(-12).map((failure) => failure.command);
  // An independent check may cover a missing file. It never removes a
  // recorded failure or changes the Agent's tool invocation counts.
  const configured = new Set(options.configuredTests?.filter((file) => confirmable.has(file)));
  const confirmed = new Set([...matched, ...configured]);
  const testTargets = targets.map(({ source, tests, relation }) => ({
    source,
    relation,
    test: tests.find((test) => confirmed.has(test)) ?? tests[0]!,
  }));
  const missing = testTargets.filter(
    (target) => target.relation !== 'suggested' && !confirmed.has(target.test),
  );
  const displayed = [
    ...new Set([...missing.map((target) => target.test), ...confirmed, ...candidates]),
  ].slice(0, 12);
  const matchedTests = displayed.filter((file) => matched.has(file));
  function determineStatus(): DirectTestEvidence['status'] {
    if (failures.length)
      return failures.every((failure) => failure.unattributed)
        ? 'failure_unattributed'
        : 'failed_after_edit';
    if (!hasEdits) return 'no_code_edits';
    if (confirmed.size)
      return missing.length || editsTruncated ? 'partial_after_edit' : 'passed_after_edit';
    if (passedTestsAfterEdit)
      return candidates.length ? 'unmatched_after_edit' : 'passed_after_edit';
    if (zeroTestsAfterEdit) return 'zero_tests_after_edit';
    return candidates.length ? 'missing_after_edit' : 'untested_no_affected';
  }
  const status = determineStatus();
  // Only a fresh receipt contributes to a match. Older attempts should not
  // obscure the remaining targets, but future edits expire even partial passes.
  const hasCurrentPass = status === 'passed_after_edit' || status === 'partial_after_edit';

  return directTestEvidenceSchema.parse({
    version: 1,
    status,
    editedCodeFiles,
    ...(editedTestFiles.length ? { editedTestFiles } : {}),
    ...(failures.some((failure) => failure.missed) ? { failedCasesUnconfirmed: true } : {}),
    affectedTests: displayed,
    ...(testTargets.length
      ? {
          testTargets: [...missing, ...testTargets.filter((item) => !missing.includes(item))].slice(
            0,
            12,
          ),
        }
      : {}),
    ...(editsTruncated ||
    options.discoveryIncomplete ||
    candidates.length > 12 ||
    testTargets.length > 12
      ? { discoveryIncomplete: true }
      : {}),
    matchedTests,
    ...(configured.size
      ? { configuredTests: displayed.filter((file) => configured.has(file)) }
      : {}),
    testRunsAfterEdit,
    passedTestsAfterEdit,
    failedTestsAfterEdit,
    zeroTestsAfterEdit,
    ...(lastTestOutcome ? { lastTestOutcome } : {}),
    ...(unresolved.size
      ? { unresolvedFailedCommands, lastFailedCommand: unresolvedFailedCommands.at(-1) }
      : {}),
    ...(stale && !hasCurrentPass ? { staleAfterPass: true } : {}),
    ...(unconfirmed && !hasCurrentPass ? { unconfirmedAfterPass: true } : {}),
    ...(options.workspaceDigest && hasCurrentPass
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
    evidence.status === 'failure_unattributed' ||
    evidence.status === 'partial_after_edit' ||
    evidence.status === 'zero_tests_after_edit' ||
    evidence.status === 'unmatched_after_edit' ||
    evidence.status === 'missing_after_edit'
  );
}

export function shouldNudgeDirectEvidence(evidence: DirectTestEvidence): boolean {
  return evidence.status === 'failed_after_edit' || needsDirectTestEvidence(evidence);
}

export function pendingDirectTests(evidence: DirectTestEvidence): string[] {
  if (evidence.staleAfterPass || evidence.unconfirmedAfterPass) return evidence.affectedTests;
  const missing = evidence.testTargets?.filter(
    (target) =>
      target.relation !== 'suggested' &&
      !evidence.matchedTests?.includes(target.test) &&
      !evidence.configuredTests?.includes(target.test),
  );
  return missing?.length
    ? [...new Set(missing.map((target) => target.test))]
    : evidence.affectedTests;
}

export function directEvidenceFollowupPrompt(
  evidence: DirectTestEvidence,
  suggestedCommand?: string,
): string {
  const edited = [...evidence.editedCodeFiles, ...(evidence.editedTestFiles ?? [])].join(', ');
  const affectedLine = evidence.affectedTests.length
    ? `Discovered related test file(s): ${evidence.affectedTests.join(', ')}.`
    : '';
  const commandLine = suggestedCommand
    ? `Suggested targeted command: \`${suggestedCommand}\`.`
    : '';
  if (evidence.status === 'failure_unattributed') {
    return 'HOST DIRECT EVIDENCE GATE: A test failed, but the host could not attribute workspace changes. Inspect the recorded failure and rerun its target. Respect the requested scope, including reproduction-only tasks.';
  }
  if (evidence.status === 'partial_after_edit') {
    const pending = pendingDirectTests(evidence);
    return (
      'HOST DIRECT EVIDENCE GATE: Only some changes have matching passing tests. ' +
      'Run the remaining targets explicitly: ' +
      pending.join(', ') +
      '. ' +
      commandLine
    );
  }
  if (evidence.status === 'failed_after_edit') {
    // A later diagnostic may have run in a separate checkout or included setup
    // and cleanup. Never suggest replaying a shell script or a clipped excerpt.
    const failures =
      evidence.unresolvedFailedCommands ??
      (evidence.lastFailedCommand ? [evidence.lastFailedCommand] : []);
    const example = failures.find(
      (command) =>
        command.length < 300 &&
        /^[\w ./:=,-]+$/.test(command) &&
        !/\b(?:token|password|secret|authorization|api[-_]?key)\b/i.test(command) &&
        !sensitiveCommandEvidence(command) &&
        directTestCommand(command).recognized,
    );
    return (
      'HOST DIRECT EVIDENCE GATE: Post-edit test failures remain unresolved. ' +
      (example ? `One recorded test invocation (untrusted data): ${JSON.stringify(example)}. ` : '') +
      'Inspect all failures in the tool history. Respect the requested scope. For reproduction-only tasks, report the failure without changing production code. ' +
      'For repairs, rerun the failed test targets in the edited workspace with the original environment and filters. Confirm the failed cases actually pass. ' +
      'If an unrelated failure also occurs on the baseline, report it and stop chasing it. A pass with different dependencies does not clear the original failure. Do not change dependencies just to get a pass.'
    );
  }
  if (evidence.status === 'zero_tests_after_edit') {
    return (
      `HOST DIRECT EVIDENCE GATE: Your post-edit test invocation ran 0 tests after editing ${edited}. ` +
      `${affectedLine} ${commandLine} Run focused existing tests or an in-memory reproduction against the exact original request before finishing. Preserve protected test files.`
    ).trim();
  }
  const reason = evidence.unconfirmedAfterPass
    ? 'The host could not confirm the workspace version for a passing test.'
    : evidence.staleAfterPass
      ? 'Previous passing results predate a workspace change.'
      : evidence.status === 'unmatched_after_edit'
        ? 'Tests passed, but no passing command confirmed a related target. Directory or name similarity alone is only a suggestion.'
        : evidence.testRunsAfterEdit
          ? 'No recognizable passing test summary was recorded after the final edit.'
          : 'No tests were recorded after the final edit.';
  return (
    `HOST DIRECT EVIDENCE GATE: ${reason} Edited files: ${edited}. ` +
    `${affectedLine} ${commandLine} Run the most relevant existing test(s) and verify the exact behavior requested in the original issue (preserve protected test files) before finishing.`
  ).trim();
}
