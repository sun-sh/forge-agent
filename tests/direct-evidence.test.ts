import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createExecutionState } from '../src/task/controller.js';
import {
  directEvidenceFollowupPrompt,
  evaluateDirectEvidence,
  shouldNudgeDirectEvidence,
} from '../src/task/direct-evidence.js';
import { executionResult } from '../src/task/lifecycle.js';
import { taskResult } from '../src/task/result.js';
import { discoverAffectedTests } from '../src/verification/test-discovery.js';

const SHELL_TOOLS = new Set(['bash', 'powershell']);

function makeTaskEntries(
  taskId: string,
  steps: Array<
    | { tool: 'edit' | 'write'; path: string; isError?: boolean }
    | { tool: 'bash'; command: string; output: string; isError?: boolean }
    | { tool: 'run_affected_tests'; paths: string[]; output: string; isError?: boolean }
  >,
) {
  const entries: Array<{ type: string; customType?: string; data?: unknown; message?: unknown }> = [
    { type: 'custom', customType: 'pforge.task', data: { id: taskId } },
  ];
  let idx = 0;
  for (const step of steps) {
    const id = `call-${++idx}`;
    const args =
      step.tool === 'bash'
        ? { command: step.command }
        : step.tool === 'run_affected_tests'
          ? { paths: step.paths }
          : { path: step.path };
    entries.push({
      type: 'message',
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', id, name: step.tool, arguments: args }],
      },
    });
    entries.push({
      type: 'message',
      message: {
        role: 'toolResult',
        toolCallId: id,
        toolName: step.tool,
        isError: Boolean(step.isError),
        content: [
          {
            type: 'text',
            text: step.tool === 'bash' || step.tool === 'run_affected_tests' ? step.output : 'ok',
          },
        ],
      },
    });
  }
  return entries;
}

describe('discoverAffectedTests', () => {
  it('discovers matching Python, TS, and Go test files while returning empty for greenfield web dirs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-test-discovery-'));
    try {
      await mkdir(join(root, 'sphinx', 'domains'), { recursive: true });
      await mkdir(join(root, 'tests'), { recursive: true });
      await mkdir(join(root, 'src', 'task'), { recursive: true });
      await writeFile(join(root, 'sphinx', 'domains', 'std.py'), '');
      await writeFile(join(root, 'tests', 'test_domain_std.py'), '');
      await writeFile(join(root, 'tests', 'test_unrelated.py'), '');
      await writeFile(join(root, 'src', 'task', 'result.ts'), '');
      await writeFile(join(root, 'tests', 'task-result.test.ts'), '');

      const pyFound = await discoverAffectedTests(root, ['sphinx/domains/std.py']);
      expect(pyFound).toEqual(['tests/test_domain_std.py']);

      const tsFound = await discoverAffectedTests(root, ['src/task/result.ts']);
      expect(tsFound).toEqual(['tests/task-result.test.ts']);

      const webFound = await discoverAffectedTests(root, ['index.html', 'style.css']);
      expect(webFound).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('prioritizes matching subsystem test directories over loosely matching unrelated suites', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-test-discovery-django-'));
    try {
      await mkdir(join(root, 'django', 'db', 'migrations'), { recursive: true });
      await mkdir(join(root, 'tests', 'migrations'), { recursive: true });
      await mkdir(join(root, 'tests', 'gis_tests', 'geoapp'), { recursive: true });
      await writeFile(join(root, 'django', 'db', 'migrations', 'serializer.py'), '');
      await writeFile(join(root, 'tests', 'migrations', 'test_writer.py'), '');
      await writeFile(join(root, 'tests', 'migrations', 'test_optimizer.py'), '');
      await writeFile(join(root, 'tests', 'gis_tests', 'geoapp', 'test_serializers.py'), '');

      const found = await discoverAffectedTests(root, ['django/db/migrations/serializer.py']);
      expect(found.slice(0, 2)).toEqual([
        'tests/migrations/test_writer.py',
        'tests/migrations/test_optimizer.py',
      ]);

      await mkdir(join(root, 'pylint', 'lint'), { recursive: true });
      await mkdir(join(root, 'tests', 'lint'), { recursive: true });
      await writeFile(join(root, 'pylint', 'lint', 'expand_modules.py'), '');
      await writeFile(join(root, 'tests', 'lint', 'unittest_expand_modules.py'), '');
      await writeFile(join(root, 'tests', 'lint', 'unittest_lint.py'), '');
      const pylintFound = await discoverAffectedTests(root, ['pylint/lint/expand_modules.py']);
      expect(pylintFound[0]).toBe('tests/lint/unittest_expand_modules.py');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('DirectEvidenceGate', () => {
  it('reports passed_after_edit when tests run and pass after the final code edit', () => {
    const entries = makeTaskEntries('t1', [
      { tool: 'edit', path: 'src/app.py' },
      { tool: 'bash', command: 'pytest tests/test_app.py -q', output: '3 passed in 0.12s' },
    ]);
    const evidence = evaluateDirectEvidence(entries, 't1', SHELL_TOOLS, ['tests/test_app.py']);
    expect(evidence.status).toBe('passed_after_edit');
    expect(evidence.passedTestsAfterEdit).toBe(1);
    expect(shouldNudgeDirectEvidence(evidence)).toBe(false);
  });

  it('detects stale tests when a code edit occurs after the last test run', () => {
    const entries = makeTaskEntries('t2', [
      { tool: 'edit', path: 'src/app.py' },
      { tool: 'bash', command: 'pytest tests/test_app.py -q', output: '3 passed in 0.12s' },
      { tool: 'edit', path: 'src/app.py' },
    ]);
    const evidence = evaluateDirectEvidence(entries, 't2', SHELL_TOOLS, ['tests/test_app.py']);
    expect(evidence.status).toBe('missing_after_edit');
    expect(evidence.testRunsAfterEdit).toBe(0);
    expect(shouldNudgeDirectEvidence(evidence)).toBe(true);
    expect(directEvidenceFollowupPrompt(evidence)).toContain('tests/test_app.py');
  });

  it('blocks direct task settlement and redacts sensitive failing commands when final tests fail', () => {
    const entries = makeTaskEntries('t3', [
      { tool: 'edit', path: 'src/app.py' },
      {
        tool: 'bash',
        command: 'API_KEY=sk-secretvalue123456 pytest tests/test_app.py',
        output: '1 failed, 2 passed in 0.20s',
        isError: true,
      },
    ]);
    const evidence = evaluateDirectEvidence(entries, 't3', SHELL_TOOLS, ['tests/test_app.py']);
    expect(evidence.status).toBe('failed_after_edit');
    expect(evidence.lastFailedCommand).toBe('<redacted command>');
    expect(shouldNudgeDirectEvidence(evidence)).toBe(true);

    const task = createExecutionState('Fix bug', { workflow: 'direct', mode: 'agent' });
    task.directEvidence = evidence;
    const settled = executionResult(task, { outcome: 'completed' });
    expect(settled.status).toBe('needs_attention');
    expect(taskResult(settled)).toMatchObject({
      status: 'blocked',
      deliveryState: 'blocked',
      directTestEvidence: 'failed_after_edit',
    });
  });

  it('does not nudge greenfield tasks with no discovered affected tests', () => {
    const entries = makeTaskEntries('t4', [{ tool: 'write', path: 'script.js' }]);
    const evidence = evaluateDirectEvidence(entries, 't4', SHELL_TOOLS, []);
    expect(evidence.status).toBe('untested_no_affected');
    expect(shouldNudgeDirectEvidence(evidence)).toBe(false);
  });

  it('treats run_affected_tests pass/fail receipts as post-edit test evidence without duplicate nudging', () => {
    const passedEntries = makeTaskEntries('t5', [
      { tool: 'edit', path: 'seaborn/_stats/regression.py' },
      {
        tool: 'run_affected_tests',
        paths: ['seaborn/_stats/regression.py'],
        output: '[pytest] python -m pytest -q tests/_stats/test_regression.py (420ms, exit=0)\n\n5 passed in 0.42s',
      },
    ]);
    const passed = evaluateDirectEvidence(passedEntries, 't5', SHELL_TOOLS, [
      'tests/_stats/test_regression.py',
    ]);
    expect(passed.status).toBe('passed_after_edit');
    expect(passed.passedTestsAfterEdit).toBe(1);
    expect(shouldNudgeDirectEvidence(passed)).toBe(false);

    const failedEntries = makeTaskEntries('t6', [
      { tool: 'edit', path: 'seaborn/_stats/regression.py' },
      {
        tool: 'run_affected_tests',
        paths: ['seaborn/_stats/regression.py'],
        output: '[pytest] python -m pytest -q tests/_stats/test_regression.py (420ms, exit=1)\n\n1 failed',
        isError: true,
      },
    ]);
    const failed = evaluateDirectEvidence(failedEntries, 't6', SHELL_TOOLS, [
      'tests/_stats/test_regression.py',
    ]);
    expect(failed.status).toBe('failed_after_edit');
    expect(shouldNudgeDirectEvidence(failed)).toBe(true);

    const skippedEntries = makeTaskEntries('t7', [
      { tool: 'edit', path: 'seaborn/_stats/regression.py' },
      {
        tool: 'run_affected_tests',
        paths: ['seaborn/_stats/regression.py'],
        output: 'No matching repository test files were discovered for the supplied paths.',
      },
    ]);
    const skipped = evaluateDirectEvidence(skippedEntries, 't7', SHELL_TOOLS, [
      'tests/_stats/test_regression.py',
    ]);
    expect(skipped.status).toBe('missing_after_edit');
    expect(shouldNudgeDirectEvidence(skipped)).toBe(true);
  });

  it('normalizes absolute edited paths inside projectRoot without duplicates', () => {
    const root = join(tmpdir(), 'forge-abs-root');
    const absFile = join(root, 'pylint', 'lint', 'pylinter.py');
    const entries = makeTaskEntries('t8', [
      { tool: 'edit', path: absFile },
      { tool: 'bash', command: 'pytest tests/lint/unittest_lint.py', output: '4 passed in 0.2s' },
    ]);
    const evidence = evaluateDirectEvidence(
      entries,
      't8',
      SHELL_TOOLS,
      ['tests/lint/unittest_lint.py'],
      ['pylint/lint/pylinter.py'],
      root,
    );
    expect(evidence.editedCodeFiles).toEqual(['pylint/lint/pylinter.py']);
    expect(evidence.status).toBe('passed_after_edit');
  });

  it('keeps unresolved test failures regardless of subsequent unrelated passes, unknown outputs, or zero-test runs', () => {
    const failThenUnrelated = makeTaskEntries('t9', [
      { tool: 'write', path: 'sum.cjs' },
      {
        tool: 'bash',
        command: 'node --test --test-reporter=tap sum.test.cjs',
        output: '# tests 1\n# pass 0\n# fail 1',
        isError: true,
      },
      {
        tool: 'bash',
        command: 'node --test --test-reporter=tap unrelated.test.cjs',
        output: '# tests 1\n# pass 1\n# fail 0',
      },
    ]);
    const e1 = evaluateDirectEvidence(failThenUnrelated, 't9', SHELL_TOOLS, ['sum.test.cjs']);
    expect(e1.status).toBe('failed_after_edit');
    expect(e1.unresolvedFailedCommands).toEqual(['node --test --test-reporter=tap sum.test.cjs']);
    expect(shouldNudgeDirectEvidence(e1)).toBe(true);

    const unrelatedThenFail = makeTaskEntries('t10', [
      { tool: 'write', path: 'sum.cjs' },
      {
        tool: 'bash',
        command: 'node --test --test-reporter=tap unrelated.test.cjs',
        output: '# tests 1\n# pass 1\n# fail 0',
      },
      {
        tool: 'bash',
        command: 'node --test --test-reporter=tap sum.test.cjs',
        output: '# tests 1\n# pass 0\n# fail 1',
        isError: true,
      },
    ]);
    const e2 = evaluateDirectEvidence(unrelatedThenFail, 't10', SHELL_TOOLS, ['sum.test.cjs']);
    expect(e2.status).toBe(e1.status);
    expect(e2.unresolvedFailedCommands).toEqual(e1.unresolvedFailedCommands);

    const sameTargetCleared = makeTaskEntries('t11', [
      { tool: 'write', path: 'sum.cjs' },
      {
        tool: 'bash',
        command: 'node --test --test-reporter=tap sum.test.cjs',
        output: '# tests 1\n# pass 0\n# fail 1',
        isError: true,
      },
      {
        tool: 'bash',
        command: 'node --test sum.test.cjs',
        output: 'ℹ tests 1\nℹ pass 1\nℹ fail 0\nℹ skipped 0',
      },
    ]);
    const e3 = evaluateDirectEvidence(sameTargetCleared, 't11', SHELL_TOOLS, ['sum.test.cjs']);
    expect(e3.status).toBe('passed_after_edit');
    expect(e3.unresolvedFailedCommands).toBeUndefined();
    expect(shouldNudgeDirectEvidence(e3)).toBe(false);
  });

  it('invalidates prior passing tests when workspace changes after the last passing test and rejects skipped-only runs', () => {
    const staleEntries = makeTaskEntries('t12', [
      { tool: 'write', path: 'sum.cjs' },
      {
        tool: 'bash',
        command: 'node --test --test-reporter=tap sum.test.cjs',
        output: '# tests 1\n# pass 1\n# fail 0',
      },
      {
        tool: 'bash',
        command: 'node change.cjs',
        output: '',
      },
    ]);
    const stale = evaluateDirectEvidence(staleEntries, 't12', SHELL_TOOLS, ['sum.test.cjs'], [], {
      staleAfterLastPass: true,
    });
    expect(stale.status).toBe('missing_after_edit');
    expect(stale.staleAfterPass).toBe(true);
    expect(shouldNudgeDirectEvidence(stale)).toBe(true);

    const skippedOnlyEntries = makeTaskEntries('t13', [
      { tool: 'write', path: 'sum.cjs' },
      {
        tool: 'bash',
        command: 'node --test --test-reporter=tap skipped.test.cjs',
        output: '# tests 1\n# pass 0\n# fail 0\n# skipped 1',
      },
    ]);
    const skippedOnly = evaluateDirectEvidence(skippedOnlyEntries, 't13', SHELL_TOOLS, [
      'sum.test.cjs',
    ]);
    expect(skippedOnly.status).toBe('zero_tests_after_edit');
    expect(shouldNudgeDirectEvidence(skippedOnly)).toBe(true);
  });
});
