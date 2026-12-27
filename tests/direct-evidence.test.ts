import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createExecutionState } from '../src/task/controller.js';
import {
  directEvidenceFollowupPrompt,
  evaluateDirectEvidence,
  shouldNudgeDirectEvidence,
  refreshDirectEvidence,
} from '../src/task/direct-evidence.js';
import { executionResult } from '../src/task/lifecycle.js';
import { taskResult } from '../src/task/result.js';
import { discoverAffectedTests } from '../src/verification/test-discovery.js';

import {
  createDirectEvidenceTracker,
  collectWebDirectEvidence,
} from '../src/web/session-extensions.js';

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
  const edit = { tool: 'write', path: 'price.cjs' } as const;
  const pass = (command: string) =>
    ({ tool: 'bash', command, output: '# tests 1\n# pass 1\n# fail 0' }) as const;
  const fail = (command: string) =>
    ({ tool: 'bash', command, output: '# tests 1\n# pass 0\n# fail 1', isError: true }) as const;
  const price = 'node --test price.test.cjs';
  const format = 'node --test format.test.cjs';
  function priceEvidence(...steps: Parameters<typeof makeTaskEntries>[1]) {
    return evaluateDirectEvidence(
      makeTaskEntries('price', [edit, ...steps]),
      'price',
      SHELL_TOOLS,
      ['price.test.cjs'],
    );
  }

  it.each(['npm test', 'pnpm run test', 'yarn test', 'bun test', 'node --test', format])(
    'never lets %s clear another failure, in either order',
    (other) => {
      for (const steps of [
        [fail(price), pass(other)],
        [pass(other), fail(price)],
      ]) {
        const evidence = priceEvidence(...steps);
        expect(evidence).toMatchObject({
          status: 'failed_after_edit',
          unresolvedFailedCommands: [price],
          failedTestsAfterEdit: 1,
          passedTestsAfterEdit: 1,
        });
        expect(shouldNudgeDirectEvidence(evidence)).toBe(true);
        expect(directEvidenceFollowupPrompt(evidence)).not.toContain('latest test run');
        const task = createExecutionState('Fix price', { workflow: 'direct', mode: 'agent' });
        task.directEvidence = evidence;
        const settled = executionResult(task, { outcome: 'completed' });
        expect(settled.status).toBe('needs_attention');
        expect(taskResult(settled).deliveryState).toBe('blocked');
      }
    },
  );

  it.each([
    format,
    'npm test',
    'node --test',
    'node --test other/price.test.cjs',
    'node --test PRICE.test.cjs',
    'node --test not-price.test.cjs',
    'node --test format.test.cjs # price.test.cjs',
    'npm test && echo price.test.cjs',
    'node --test --test-name-pattern price.test.cjs format.test.cjs',
  ])('keeps a positive receipt separate from a target match for %s', (command) => {
    const evidence = priceEvidence(pass(command));
    expect(evidence).toMatchObject({
      status: 'unmatched_after_edit',
      matchedTests: [],
      passedTestsAfterEdit: 1,
    });
    expect(shouldNudgeDirectEvidence(evidence)).toBe(true);
    expect(directEvidenceFollowupPrompt(evidence)).toContain('price.test.cjs');
    expect(directEvidenceFollowupPrompt(evidence)).not.toContain('no test execution');
  });

  it('does not clear a failure by editing, changing only filename case or changing filters', () => {
    expect(priceEvidence(fail(price), edit, pass(format)).status).toBe('failed_after_edit');
    expect(priceEvidence(fail(price), pass('node --test PRICE.test.cjs')).status).toBe(
      'failed_after_edit',
    );
    expect(
      priceEvidence(fail(price), pass('node --test --test-name-pattern=one price.test.cjs')).status,
    ).toBe('failed_after_edit');
    expect(priceEvidence(fail(price), edit, pass(price))).toMatchObject({
      status: 'passed_after_edit',
      matchedTests: ['price.test.cjs'],
      failedTestsAfterEdit: 0,
    });
    expect(priceEvidence(fail(price), fail(format), pass(price)).unresolvedFailedCommands).toEqual([
      format,
    ]);
  });

  it.each([
    ['node --test --test-reporter tap "./price.test.cjs"', 'price.test.cjs'],
    ['npx vitest run "tests/price tiers.spec.ts"', 'tests/price tiers.spec.ts'],
    ['npx jest --runInBand .\\tests\\price.test.ts', 'tests/price.test.ts'],
    ['python -m pytest -q tests/test_price.py::test_round', 'tests/test_price.py'],
    ['python -m unittest tests.test_price.PriceTests', 'tests/test_price.py'],
    ['python tests/runtests.py payments.test_price', 'tests/payments/test_price.py'],
  ])('records only the matching candidate for %s', (command, target) => {
    const entries = makeTaskEntries('case', [edit, pass(command)]);
    expect(
      evaluateDirectEvidence(entries, 'case', SHELL_TOOLS, [target, 'other.test.js']),
    ).toMatchObject({
      status: 'passed_after_edit',
      matchedTests: [target],
    });
  });

  it('allows equivalent literal paths but keeps pytest node IDs and filters distinct', () => {
    expect(
      priceEvidence(fail(price), pass('node --test --test-reporter=tap "./price.test.cjs"')).status,
    ).toBe('passed_after_edit');
    expect(
      priceEvidence(
        fail('pytest -q tests/test_price.py::test_discount'),
        pass('pytest ./tests/test_price.py::test_tax'),
      ).status,
    ).toBe('failed_after_edit');
    expect(
      priceEvidence(
        fail('pytest -q tests/test_price.py::test_discount'),
        pass('pytest ./tests/test_price.py::test_discount'),
      ).unresolvedFailedCommands,
    ).toBeUndefined();
  });

  it('keeps a multi-file pass with skipped tests separate from file-level results', () => {
    const command = price + ' format.test.cjs';
    const aggregate = { ...pass(command), output: '# tests 2\n# pass 1\n# fail 0\n# skipped 1' };
    expect(priceEvidence(aggregate)).toMatchObject({
      status: 'unmatched_after_edit',
      matchedTests: [],
      passedTestsAfterEdit: 1,
    });
    expect(priceEvidence(fail(command), aggregate).status).toBe('failed_after_edit');
    const colored = { ...pass(command), output: 'Tests 1 passed | 1 \u001b[33mskipped\u001b[0m' };
    expect(priceEvidence(colored).status).toBe('unmatched_after_edit');
    expect(priceEvidence(aggregate, pass(price)).status).toBe('passed_after_edit');
  });

  it('carries unresolved failures but never fresh passes across explicit rechecks', () => {
    const attempt = (
      id: string,
      resumeOf: string,
      ...steps: Parameters<typeof makeTaskEntries>[1]
    ) => {
      const entries = makeTaskEntries(id, steps);
      entries[0]!.data = { id, resumeOf };
      return entries;
    };
    const initial = makeTaskEntries('initial', [edit, fail(price)]);
    const unrelated = attempt('retry', 'initial', pass(format));
    const fixed = attempt('fixed', 'retry', edit, pass(price));
    const history = [...initial, ...unrelated, ...fixed];
    const read = (id: string) =>
      evaluateDirectEvidence(history, id, SHELL_TOOLS, ['price.test.cjs']);
    expect(read('retry')).toMatchObject({
      status: 'failed_after_edit',
      unresolvedFailedCommands: [price],
      testRunsAfterEdit: 1,
    });
    expect(read('fixed')).toMatchObject({
      status: 'passed_after_edit',
      matchedTests: ['price.test.cjs'],
    });
    history.push(...attempt('again', 'fixed'));
    expect(read('again')).toMatchObject({
      status: 'missing_after_edit',
      staleAfterPass: true,
      testRunsAfterEdit: 0,
    });
    history.push(...makeTaskEntries('separate', [pass(format)]));
    expect(read('separate').status).toBe('no_code_edits');
  });

  it('keeps failures from a prior shell-only edit when the next attempt uses edit', () => {
    const history = makeTaskEntries('shell', [fail(price)]);
    history.push({
      type: 'custom',
      customType: 'pforge.task',
      data: {
        id: 'shell',
        directEvidence: { editedCodeFiles: ['price.cjs'] },
      },
    });
    const retry = makeTaskEntries('retry', [edit, pass(format)]);
    retry[0]!.data = { id: 'retry', resumeOf: 'shell' };
    expect(
      evaluateDirectEvidence([...history, ...retry], 'retry', SHELL_TOOLS, ['price.test.cjs']),
    ).toMatchObject({
      status: 'failed_after_edit',
      unresolvedFailedCommands: [price],
    });
  });

  it.each([
    { changed: null, expected: 'unmatched_after_edit' },
    { changed: 'price.cjs', expected: 'failed_after_edit' },
  ])('keeps the observed failure boundary across a retry ($changed)', ({ changed, expected }) => {
    const original = makeTaskEntries('original', [fail(price), edit, pass(format)]);
    const result = original[2]!.message as { details?: unknown };
    result.details = { forgeDirectChange: changed };
    const retry = makeTaskEntries('retry', [pass(format)]);
    retry[0]!.data = { id: 'retry', resumeOf: 'original' };
    for (const id of ['original', 'retry']) {
      const evidence = evaluateDirectEvidence([...original, ...retry], id, SHELL_TOOLS, [
        'price.test.cjs',
      ]);
      expect(evidence.status).toBe(expected);
      expect(evidence.unresolvedFailedCommands).toEqual(changed ? [price] : undefined);
    }
  });

  it('does not count passes without a complete workspace observation as fresh', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-receipts-'));
    try {
      await writeFile(join(root, 'price.cjs'), '');
      await writeFile(join(root, 'price.test.cjs'), '');
      const task = createExecutionState('Fix price', { workflow: 'direct', mode: 'agent' });
      const entries = makeTaskEntries(task.id, [edit, pass(price), pass(format)]);
      const tracker = createDirectEvidenceTracker();
      tracker.passes.set('call-2', undefined);
      tracker.passes.set('call-3', undefined);
      const evidence = await collectWebDirectEvidence(
        root,
        task,
        entries,
        [{ name: 'bash', sourceInfo: { source: 'builtin' } }],
        tracker,
      );
      expect(evidence).toMatchObject({
        status: 'missing_after_edit',
        unconfirmedAfterPass: true,
        matchedTests: [],
        testRunsAfterEdit: 2,
      });
      expect(shouldNudgeDirectEvidence(evidence)).toBe(true);
      expect(directEvidenceFollowupPrompt(evidence)).toContain('could not confirm');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('expires a saved Direct pass on later changes even without configured checks', () => {
    const digest = 'a'.repeat(64);
    const evidence = { ...priceEvidence(pass(price)), workspaceDigest: digest };
    expect(refreshDirectEvidence(evidence, digest)).toBe(evidence);
    const unconfirmed = refreshDirectEvidence(evidence, undefined);
    expect(unconfirmed.unconfirmedAfterPass).toBe(true);
    const stale = refreshDirectEvidence(evidence, 'b'.repeat(64));
    expect(stale.staleAfterPass).toBe(true);
    expect(stale.matchedTests).toEqual(['price.test.cjs']);
    expect(refreshDirectEvidence(stale, digest)).toBe(stale);
    expect(refreshDirectEvidence(evidence, digest, true).staleAfterPass).toBe(true);
    const task = createExecutionState('Fix price', { workflow: 'direct', mode: 'agent' });
    for (const receipt of [stale, unconfirmed]) {
      task.directEvidence = receipt;
      const settled = executionResult(task, { outcome: 'completed' });
      expect(taskResult(settled).deliveryState).toBe('needs_test_evidence');
    }
  });

  it('keeps a skipped or unrecognised targeted run from clearing a failure', () => {
    for (const output of ['# tests 1\n# pass 0\n# fail 0\n# skipped 1', 'unknown']) {
      const run = { ...pass(price), output };
      expect(priceEvidence(fail(price), run).status).toBe('failed_after_edit');
    }
    expect(priceEvidence(pass(price), edit)).toMatchObject({
      status: 'missing_after_edit',
      staleAfterPass: true,
      testRunsAfterEdit: 0,
    });
  });

  it('does not mark a skipped affected-tests tool as a successful run', () => {
    expect(
      priceEvidence({
        tool: 'run_affected_tests',
        paths: ['price.cjs'],
        output:
          '[node-test] node --test price.test.cjs (42ms, exit=0)\n# tests 1\n# pass 0\n# fail 0\n# skipped 1',
      }).status,
    ).toBe('zero_tests_after_edit');
  });

  it('does not carry a successful receipt across a changed workspace or a task boundary', () => {
    const entries = makeTaskEntries('active', [edit, pass(price), pass(format)]);
    const affected = ['price.test.cjs'];
    const stale = evaluateDirectEvidence(entries, 'active', SHELL_TOOLS, affected, [], {
      stalePassIds: new Set(['call-2']),
    });
    expect(stale).toMatchObject({
      status: 'unmatched_after_edit',
      matchedTests: [],
      staleAfterPass: true,
      passedTestsAfterEdit: 1,
    });
    expect(
      evaluateDirectEvidence(entries, 'missing', SHELL_TOOLS, affected, ['price.cjs']).status,
    ).toBe('missing_after_edit');
    const next = makeTaskEntries('next', [edit, fail(price)]);
    expect(
      evaluateDirectEvidence([...entries, ...next], 'active', SHELL_TOOLS, affected).status,
    ).toBe('passed_after_edit');
    const baseline = makeTaskEntries('active', [fail(price), edit, pass(format)]);
    expect(evaluateDirectEvidence(baseline, 'active', SHELL_TOOLS, affected).status).toBe(
      'unmatched_after_edit',
    );
  });

  it('retains an unknown summary as missing and never invents candidates for new files', () => {
    const unknown = priceEvidence({ ...pass(price), output: 'ok' });
    expect(unknown).toMatchObject({ status: 'missing_after_edit', lastTestOutcome: 'unknown' });
    expect(directEvidenceFollowupPrompt(unknown)).toContain('summary');
    const greenfield = evaluateDirectEvidence(
      makeTaskEntries('new', [edit, pass(format)]),
      'new',
      SHELL_TOOLS,
    );
    expect(greenfield).toMatchObject({ status: 'passed_after_edit', matchedTests: [] });
    expect(shouldNudgeDirectEvidence(greenfield)).toBe(false);
  });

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
        output:
          '[pytest] python -m pytest -q tests/_stats/test_regression.py (420ms, exit=0)\n\n5 passed in 0.42s',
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
        output:
          '[pytest] python -m pytest -q tests/_stats/test_regression.py (420ms, exit=1)\n\n1 failed',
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
