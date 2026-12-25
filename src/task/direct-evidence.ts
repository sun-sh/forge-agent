import { isAbsolute, relative } from 'node:path';
import { z } from 'zod';
import { classifyCommandReceipt, sensitiveCommandEvidence } from './review-evidence.js';
import { isCodeFilePath } from '../verification/test-discovery.js';

interface BranchEntry {
  type: string;
  customType?: string;
  data?: unknown;
  message?: unknown;
}

export const directTestEvidenceSchema = z
  .object({
    version: z.literal(1),
    status: z.enum([
      'no_code_edits',
      'passed_after_edit',
      'failed_after_edit',
      'zero_tests_after_edit',
      'missing_after_edit',
      'untested_no_affected',
    ]),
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
  })
  .strict();

export type DirectTestEvidence = z.infer<typeof directTestEvidenceSchema>;

export interface EvaluateDirectEvidenceOptions {
  projectRoot?: string;
  staleAfterLastPass?: boolean;
}

function normalizeTestCommandKey(command: string): {
  key: string;
  family: string;
  broad: boolean;
} {
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (
      /^--(?:test-reporter|reporter|color)=/i.test(token) ||
      /^(?:-q|--quiet|-v|--verbose|--no-color|--color)$/i.test(token)
    ) {
      continue;
    }
    if (/^(?:--test-reporter|--reporter|--verbosity)$/i.test(token)) {
      i++;
      continue;
    }
    kept.push(token);
  }
  const key = kept.join(' ').toLowerCase();
  let family = 'generic';
  if (/\b(?:pytest|py\.test)\b/.test(key)) family = 'pytest';
  else if (/\bruntests\.py\b|\bmanage\.py\s+test\b/.test(key)) family = 'django-test';
  else if (/\bunittest\b/.test(key)) family = 'unittest';
  else if (/\bnode\b.*\s--test\b/.test(key)) family = 'node-test';
  else if (/\bvitest\b/.test(key)) family = 'vitest';
  else if (/\bjest\b/.test(key)) family = 'jest';
  else if (/\bgo\s+test\b/.test(key)) family = 'go-test';
  else if (/\bcargo\s+test\b/.test(key)) family = 'cargo-test';
  else if (/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b/.test(key)) family = 'package-test';

  const broad =
    /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|npx\s+(?:vitest\s+run|jest)|(?:python3?\s+-m\s+)?(?:pytest|unittest)|node\s+--test|go\s+test\s+\.\/\.\.\.|cargo\s+test)$/.test(
      key,
    );
  return { key, family, broad };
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
  return typeof raw === 'string' && raw.trim()
    ? normalizeEditedPath(raw, projectRoot)
    : undefined;
}

/**
 * Inspects builtin file-edit and shell tool receipts for the current `direct`
 * task to deterministically check whether tests were executed and passed AFTER
 * the final code edit.
 */
export function evaluateDirectEvidence(
  entries: ReadonlyArray<BranchEntry>,
  taskId: string,
  builtinShellTools: ReadonlySet<string>,
  affectedTests: ReadonlyArray<string> = [],
  extraEditedFiles: ReadonlyArray<string> = [],
  projectRootOrOptions?: string | EvaluateDirectEvidenceOptions,
): DirectTestEvidence {
  const projectRoot =
    typeof projectRootOrOptions === 'string'
      ? projectRootOrOptions
      : projectRootOrOptions?.projectRoot;
  const staleAfterLastPass =
    typeof projectRootOrOptions === 'object' && projectRootOrOptions !== null
      ? Boolean(projectRootOrOptions.staleAfterLastPass)
      : false;
  // Slice entries belonging to this task (after its first pforge.task entry).
  let startIndex = -1;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.type === 'custom' && entry.customType === 'pforge.task') {
      const data = entry.data as { id?: string } | undefined;
      if (data?.id === taskId) {
        startIndex = i;
        break;
      }
    }
  }
  const relevant = startIndex >= 0 ? entries.slice(startIndex) : entries.slice(-200);

  const callMeta = new Map<string, { name: string; command?: string; path?: string }>();
  const editedSet = new Set<string>();
  const events: Array<
    | { kind: 'code_edit'; path: string }
    | {
        kind: 'shell';
        command: string;
        classification: ReturnType<typeof classifyCommandReceipt>;
      }
  > = [];

  for (const entry of relevant) {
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
          editedSet.add(meta.path);
          events.push({ kind: 'code_edit', path: meta.path });
        }
        continue;
      }

      if (toolName === 'run_affected_tests') {
        const output = extractText(message['content']);
        const skipped =
          /No matching repository test files|no supported test runner/i.test(output);
        if (!skipped) {
          events.push({
            kind: 'shell',
            command: 'run_affected_tests',
            classification: {
              kind: 'test',
              outcome: isError ? 'failed' : 'passed',
            },
          });
        }
        continue;
      }

      if (builtinShellTools.has(toolName) && meta?.command) {
        const output = extractText(message['content']);
        const classification = classifyCommandReceipt(meta.command, output, isError);
        events.push({ kind: 'shell', command: meta.command, classification });
      }
    }
  }

  for (const path of extraEditedFiles) {
    const normalized = normalizeEditedPath(path, projectRoot);
    if (isCodeFilePath(normalized)) editedSet.add(normalized);
  }

  const editedCodeFiles = [...editedSet].sort().slice(0, 50);
  const boundedAffected = [...new Set(affectedTests)].slice(0, 12);

  if (!editedCodeFiles.length) {
    return directTestEvidenceSchema.parse({
      version: 1,
      status: 'no_code_edits',
      editedCodeFiles: [],
      affectedTests: boundedAffected,
      testRunsAfterEdit: 0,
      passedTestsAfterEdit: 0,
      failedTestsAfterEdit: 0,
      zeroTestsAfterEdit: 0,
    });
  }

  let lastEditIdx = -1;
  for (let i = 0; i < events.length; i++) {
    if (events[i]!.kind === 'code_edit') lastEditIdx = i;
  }

  const postEditShells = events
    .slice(lastEditIdx + 1)
    .filter((event): event is Extract<typeof event, { kind: 'shell' }> => event.kind === 'shell');

  let testRunsAfterEdit = 0;
  let passedTestsAfterEdit = 0;
  let failedTestsAfterEdit = 0;
  let zeroTestsAfterEdit = 0;
  let lastTestOutcome: DirectTestEvidence['lastTestOutcome'];
  let lastFailedCommand: string | undefined;
  const unresolvedFailures = new Map<string, { command: string; family: string }>();

  for (const run of postEditShells) {
    if (run.classification.kind !== 'test') continue;
    testRunsAfterEdit++;
    lastTestOutcome = run.classification.outcome;
    const normalized = normalizeTestCommandKey(run.command);
    if (run.classification.outcome === 'passed') {
      passedTestsAfterEdit++;
      if (unresolvedFailures.has(normalized.key)) {
        unresolvedFailures.delete(normalized.key);
      } else if (normalized.broad) {
        for (const [k, info] of unresolvedFailures) {
          if (normalized.family === 'package-test' || info.family === normalized.family) {
            unresolvedFailures.delete(k);
          }
        }
      }
    } else if (run.classification.outcome === 'failed') {
      failedTestsAfterEdit++;
      const safeCommand = sensitiveCommandEvidence(run.command)
        ? '<redacted command>'
        : run.command.slice(0, 300);
      lastFailedCommand = safeCommand;
      unresolvedFailures.set(normalized.key, { command: safeCommand, family: normalized.family });
    } else if (run.classification.outcome === 'zero_tests') {
      zeroTestsAfterEdit++;
    }
  }

  const unresolvedFailedCommands = [...unresolvedFailures.values()]
    .map((entry) => entry.command)
    .slice(0, 12);
  if (unresolvedFailedCommands.length) {
    lastFailedCommand = unresolvedFailedCommands.at(-1);
  }

  const effectivePassed = staleAfterLastPass ? 0 : passedTestsAfterEdit;
  const status: DirectTestEvidence['status'] =
    unresolvedFailedCommands.length > 0
      ? 'failed_after_edit'
      : effectivePassed > 0
        ? 'passed_after_edit'
        : !staleAfterLastPass && zeroTestsAfterEdit > 0
          ? 'zero_tests_after_edit'
          : boundedAffected.length > 0
            ? 'missing_after_edit'
            : 'untested_no_affected';

  return directTestEvidenceSchema.parse({
    version: 1,
    status,
    editedCodeFiles,
    affectedTests: boundedAffected,
    testRunsAfterEdit,
    passedTestsAfterEdit: effectivePassed,
    failedTestsAfterEdit,
    zeroTestsAfterEdit,
    ...(lastTestOutcome ? { lastTestOutcome } : {}),
    ...(lastFailedCommand ? { lastFailedCommand } : {}),
    ...(unresolvedFailedCommands.length ? { unresolvedFailedCommands } : {}),
    ...(staleAfterLastPass ? { staleAfterPass: true } : {}),
  });
}

export function shouldNudgeDirectEvidence(evidence: DirectTestEvidence): boolean {
  return (
    evidence.status === 'failed_after_edit' ||
    evidence.status === 'zero_tests_after_edit' ||
    evidence.status === 'missing_after_edit'
  );
}

export function directEvidenceFollowupPrompt(
  evidence: DirectTestEvidence,
  suggestedCommand?: string,
): string {
  const affectedLine = evidence.affectedTests.length
    ? `Discovered related test file(s): ${evidence.affectedTests.join(', ')}.`
    : '';
  const commandLine = suggestedCommand ? `Suggested targeted command: \`${suggestedCommand}\`.` : '';
  if (evidence.status === 'failed_after_edit') {
    return (
      `HOST DIRECT EVIDENCE GATE: Your latest test run after editing ${evidence.editedCodeFiles.join(', ')} FAILED` +
      (evidence.lastFailedCommand ? ` (\`${evidence.lastFailedCommand}\`)` : '') +
      `. Diagnose and fix the failure, re-run the focused tests to confirm they pass without regressions, and verify against the exact original request before finishing. ${affectedLine} ${commandLine}`
    ).trim();
  }
  if (evidence.status === 'zero_tests_after_edit') {
    return (
      `HOST DIRECT EVIDENCE GATE: Your post-edit test invocation ran 0 tests after editing ${evidence.editedCodeFiles.join(', ')}. ` +
      `${affectedLine} ${commandLine} Run focused existing tests or an in-memory reproduction against the exact original request before finishing. Preserve protected test files.`
    ).trim();
  }
  return (
    `HOST DIRECT EVIDENCE GATE: Code files (${evidence.editedCodeFiles.join(', ')}) were modified with no test execution recorded after the final edit. ` +
    `${affectedLine} ${commandLine} Run the most relevant existing test(s) and verify the exact behavior requested in the original issue (preserve protected test files) before finishing.`
  ).trim();
}
