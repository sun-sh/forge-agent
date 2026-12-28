import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createExecutionState } from '../src/task/controller.js';
import {
  directEvidenceFollowupPrompt,
  pendingDirectTests,
  evaluateDirectEvidence,
  shouldNudgeDirectEvidence,
  refreshDirectEvidence,
} from '../src/task/direct-evidence.js';
import { executionResult } from '../src/task/lifecycle.js';
import { taskResult } from '../src/task/result.js';
import { captureWorkspace } from '../src/verification/evidence.js';
import {
  discoverAffectedTests,
  groupTestCandidates,
  rankedTestFiles,
} from '../src/verification/test-discovery.js';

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

  it('keeps weak same-folder and cross-package candidates out when a strong target exists', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-test-discovery-strength-'));
    try {
      await mkdir(join(root, 'shipping'), { recursive: true });
      await mkdir(join(root, 'packages', 'cart', 'src'), { recursive: true });
      await mkdir(join(root, 'packages', 'other', 'src'), { recursive: true });
      await mkdir(join(root, 'src'), { recursive: true });
      for (const file of [
        'shipping/price.cjs',
        'shipping/price.test.cjs',
        'shipping/format.test.cjs',
        'packages/cart/src/price.cjs',
        'packages/cart/src/price.test.cjs',
        'packages/other/src/price.test.cjs',
        'src/index.cjs',
        'src/index.test.cjs',
      ])
        await writeFile(join(root, file), '');
      expect(await discoverAffectedTests(root, ['shipping/price.cjs'])).toEqual([
        'shipping/price.test.cjs',
      ]);
      expect(await discoverAffectedTests(root, ['packages/cart/src/price.cjs'])).toEqual([
        'packages/cart/src/price.test.cjs',
      ]);
      expect(await discoverAffectedTests(root, ['src/index.cjs'])).toEqual(['src/index.test.cjs']);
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

  it('keeps the original pytest scope visible after a baseline probe and a passing temporary environment', () => {
    const original = 'python -m pytest -q tests/lint tests/config tests/test_self.py tests/test_check_parallel.py';
    const probe = 'cd "$baseline" && python -m pytest -q tests/config/test_generate.py';
    const entries = makeTaskEntries('mixed', [
      { tool: 'edit', path: 'src/app.py' },
      { ...fail(original), output: '5 failed, 310 passed, 2 skipped' },
      { ...fail(probe), output: '5 failed' },
      { ...pass('python -m pytest tests/lint -k ignore'), output: '59 passed, 183 deselected' },
      { ...pass('set -e\n"$python_bin" -m pytest tests/lint tests/config tests/test_self.py'),
        output: '315 passed, 2 skipped, 1 xfailed' },
    ]);
    const evidence = evaluateDirectEvidence(entries, 'mixed', SHELL_TOOLS, ['tests/test_app.py']);
    expect(evidence).toMatchObject({
      status: 'failed_after_edit', lastTestOutcome: 'passed', lastFailedCommand: probe,
      unresolvedFailedCommands: [original, probe],
    });
    const hint = directEvidenceFollowupPrompt(evidence, 'pytest tests/test_app.py');
    expect(hint).toContain(original);
    expect(hint).not.toContain('$baseline');
    expect(hint).not.toContain('tests/test_app.py');
    expect(hint).toContain('original environment and filters');
    expect(hint).toContain('unrelated failure');
    expect(hint).toContain('untrusted data');
    const task = createExecutionState('Fix app', { workflow: 'direct', mode: 'agent' });
    task.directEvidence = evidence;
    expect(taskResult(executionResult(task, { outcome: 'completed' })).deliveryState).toBe('blocked');
  });

  it('does not repeat compound, sensitive or clipped summaries as retry commands', () => {
    for (const command of [
      'pytest tests/test_app.py && echo other-action',
      'pytest tests/test_app.py\necho other-action',
      'pytest tests/test_app.py --password=private',
      'pytest tests/test_app.py --token private',
      'pytest tests/test_app.py --password private',
      'pytest tests/test_app.py ' + 'x'.repeat(300),
    ]) {
      const evidence = priceEvidence(fail(command));
      const hint = directEvidenceFollowupPrompt(evidence);
      expect(hint).not.toContain('tests/test_app.py');
      expect(hint).not.toContain('private');
      expect(hint).not.toContain('<redacted command>');
      expect(hint).toContain('tool history');
    }
  });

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

  it('requires a passing target for each independently paired change', () => {
    const tax = { tool: 'edit', path: 'tax.cjs' } as const;
    const taxTest = 'node --test tax.test.cjs';
    const paths = ['price.test.cjs', 'price.spec.cjs', 'tax.test.cjs'];
    const read = (...steps: Parameters<typeof makeTaskEntries>[1]) =>
      evaluateDirectEvidence(
        makeTaskEntries('task', [edit, tax, ...steps]),
        'task',
        SHELL_TOOLS,
        paths,
      );
    const partial = read(pass(price));
    expect(partial.status).toBe('partial_after_edit');
    expect(partial.matchedTests).toEqual(['price.test.cjs']);
    expect(partial.testTargets).toContainEqual({
      source: 'tax.cjs',
      test: 'tax.test.cjs',
      relation: 'paired',
    });
    expect(pendingDirectTests(partial)).toEqual(['tax.test.cjs']);
    expect(shouldNudgeDirectEvidence(partial)).toBe(true);
    expect(directEvidenceFollowupPrompt(partial)).toContain('tax.test.cjs');
    expect(directEvidenceFollowupPrompt(partial)).not.toContain('price.test.cjs');
    expect(read(pass(taxTest), pass(price)).status).toBe('passed_after_edit');
    expect(read(pass('node --test price.spec.cjs tax.test.cjs')).status).toBe('passed_after_edit');
    expect(read(fail(taxTest), pass(price)).status).toBe('failed_after_edit');
    expect(read(pass(price), tax, pass(taxTest)).status).toBe('partial_after_edit');
    const sources = Array.from({ length: 13 }, (_, i) => 'module' + i + '.cjs');
    const tests = sources.map((source) => source.replace('.cjs', '.test.cjs'));
    const many = evaluateDirectEvidence(
      makeTaskEntries('many', [pass('node --test ' + tests.slice(0, 12).join(' '))]),
      'many',
      SHELL_TOOLS,
      tests,
      sources,
    );
    expect(many).toMatchObject({ status: 'partial_after_edit', discoveryIncomplete: true });
    expect(pendingDirectTests(many)).toEqual(['module12.test.cjs']);
  });

  it('keeps weak suggestions out of matches even when no paired candidate exists', () => {
    const source = 'packages/cart/shipping/price.cjs';
    const other = 'packages/other/shipping/price.test.cjs';
    const format = 'packages/cart/shipping/format.test.cjs';
    const groups = groupTestCandidates([source], [other, format]);
    expect(groups[0]?.relation).toBe('suggested');
    const candidates = rankedTestFiles(groups);
    expect(candidates).toContain(other);
    expect(candidates).toContain(format);
    const task = makeTaskEntries('weak', [
      { tool: 'write', path: source },
      pass('node --test ' + other),
      pass('node --test ' + format),
    ]);
    expect(
      evaluateDirectEvidence(task, 'weak', SHELL_TOOLS, candidates, [], { groups }),
    ).toMatchObject({
      status: 'unmatched_after_edit',
      matchedTests: [],
      passedTestsAfterEdit: 2,
    });
    const mirror = groupTestCandidates(
      ['packages/cart/src/price.ts'],
      ['packages/cart/tests/price.test.ts', other],
    );
    expect(mirror).toEqual([
      {
        source: 'packages/cart/src/price.ts',
        tests: ['packages/cart/tests/price.test.ts'],
        relation: 'paired',
      },
    ]);
  });

  it('refreshes the current partial result separately from stale passes', () => {
    const digest = 'a'.repeat(64);
    const entries = makeTaskEntries('both', [
      edit,
      pass(price),
      { tool: 'edit', path: 'tax.cjs' },
      pass('node --test tax.test.cjs'),
    ]);
    const evidence = evaluateDirectEvidence(
      entries,
      'both',
      SHELL_TOOLS,
      ['price.test.cjs', 'tax.test.cjs'],
      [],
      { workspaceDigest: digest },
    );
    expect(evidence).toMatchObject({ status: 'partial_after_edit', workspaceDigest: digest });
    expect(evidence.staleAfterPass).toBeUndefined();
    expect(pendingDirectTests(evidence)).toEqual(['price.test.cjs']);
    const stale = refreshDirectEvidence(evidence, 'b'.repeat(64));
    expect(stale.staleAfterPass).toBe(true);
    expect(pendingDirectTests(stale)).toEqual(['price.test.cjs', 'tax.test.cjs']);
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

  it.each(['tap', 'spec'])(
    'requires the original failed case on a %s rerun, including rechecks',
    (reporter) => {
      const row = (name: string, result: 'ok' | 'fail' | 'skip') =>
        reporter === 'tap'
          ? (result === 'fail' ? 'not ok' : 'ok') +
            ' 1 - ' +
            name +
            (result === 'skip' ? ' # SKIP' : '')
          : { ok: '✔', fail: '✖', skip: '﹣' }[result] +
            ' ' +
            name +
            ' (1.1ms)' +
            (result === 'skip' ? ' # pending' : '');
      const run = (a: 'ok' | 'fail' | 'skip', b: 'ok' | 'fail' | 'skip', title = 'price total') => {
        const summary =
          '# tests 2\n# pass 1\n# fail ' +
          Number(a === 'fail' || b === 'fail') +
          '\n# skipped ' +
          Number(a === 'skip' || b === 'skip');
        return {
          ...pass(price),
          output: [
            row(title, a),
            row('format', b),
            reporter === 'tap' ? summary : summary.replaceAll('#', 'ℹ'),
          ].join('\n'),
        };
      };
      const bad = run('fail', 'ok');
      const missed = run('skip', 'ok');
      const fixed = run('ok', 'skip');
      expect(priceEvidence(bad, edit, missed)).toMatchObject({
        status: 'failed_after_edit',
        failedCasesUnconfirmed: true,
        matchedTests: [],
        unresolvedFailedCommands: [price],
      });
      expect(priceEvidence(bad, edit, fixed).status).toBe('passed_after_edit');
      expect(priceEvidence(bad, edit, run('ok', 'skip', 'format')).status).toBe(
        'failed_after_edit',
      );
      expect(priceEvidence(bad, edit, run('ok', 'skip', 'renamed')).status).toBe(
        'failed_after_edit',
      );
      expect(priceEvidence(bad, run('ok', 'fail'), fixed).status).toBe('failed_after_edit');
      const initial = makeTaskEntries('first', [edit, bad]);
      const retry = makeTaskEntries('second', [edit, missed]);
      retry[0]!.data = { id: 'second', resumeOf: 'first' };
      const evidence = evaluateDirectEvidence([...initial, ...retry], 'second', SHELL_TOOLS, [
        'price.test.cjs',
      ]);
      expect(evidence.status).toBe('failed_after_edit');
      expect(JSON.stringify(evidence)).not.toContain('price total');
    },
  );

  it('does not infer a repair from ambiguous, truncated or stale output', () => {
    const partial = { ...pass(price), output: '# tests 2\n# pass 1\n# fail 0\n# skipped 1' };
    expect(priceEvidence(fail(price), partial).status).toBe('failed_after_edit');
    expect(
      priceEvidence(fail(price), {
        ...partial,
        output: '    ok 1 - price\n    ok 2 - format # SKIP\n' + partial.output,
      }).status,
    ).toBe('failed_after_edit');
    const entries = makeTaskEntries('task', [edit, fail(price), pass(price)]);
    const read = () => evaluateDirectEvidence(entries, 'task', SHELL_TOOLS, ['price.test.cjs']);
    const message = entries.at(-1)!.message as { details?: unknown; structuredContent?: unknown };
    message.details = { truncation: { truncated: true } };
    expect(read().status).toBe('failed_after_edit');
    message.details = undefined;
    message.structuredContent = { exit_code: 1 };
    expect(read().failedTestsAfterEdit).toBe(2);
    message.structuredContent = undefined;
    expect(
      evaluateDirectEvidence(entries, 'task', SHELL_TOOLS, ['price.test.cjs'], [], {
        stalePassIds: new Set(['call-3']),
      }).status,
    ).toBe('failed_after_edit');
  });

  it('records test-only changes separately and invalidates earlier passes', () => {
    const testEdit = { tool: 'write', path: 'price.test.cjs' } as const;
    const read = (...steps: Parameters<typeof makeTaskEntries>[1]) =>
      evaluateDirectEvidence(makeTaskEntries('tests', steps), 'tests', SHELL_TOOLS);
    expect(read(testEdit, fail(price))).toMatchObject({
      status: 'failed_after_edit',
      editedCodeFiles: [],
      editedTestFiles: ['price.test.cjs'],
      affectedTests: ['price.test.cjs'],
    });
    expect(read(testEdit, pass(price)).status).toBe('passed_after_edit');
    expect(read(testEdit, pass(format)).status).toBe('unmatched_after_edit');
    expect(read(testEdit, pass(price), testEdit).staleAfterPass).toBe(true);
    expect(read(testEdit, fail(price), testEdit, pass(format)).status).toBe('failed_after_edit');
  });

  it('keeps unattributed failures visible without inventing a changed file or a baseline', () => {
    const entries = makeTaskEntries('task', [fail(price), pass(format)]);
    const result = entries[2]!.message as { details?: unknown };
    result.details = { forgeDirectUnattributed: true };
    const read = () => evaluateDirectEvidence(entries, 'task', SHELL_TOOLS);
    expect(read()).toMatchObject({
      status: 'failure_unattributed',
      editedCodeFiles: [],
      lastFailedCommand: price,
    });
    expect(shouldNudgeDirectEvidence(read())).toBe(true);
    const task = createExecutionState('Fix price', { workflow: 'direct', mode: 'agent' });
    task.directEvidence = read();
    expect(taskResult(executionResult(task, { outcome: 'completed' })).deliveryState).toBe(
      'needs_test_evidence',
    );
    result.details = { forgeDirectChange: null };
    expect(read().status).toBe('no_code_edits');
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

  it.each(['stalePassIds', 'unconfirmedPassIds'] as const)(
    'preserves a rejected repair across rechecks when its original tracker is gone (%s)',
    (flag) => {
      const first = makeTaskEntries('first', [edit, fail(price), edit, pass(price)]);
      const candidates = ['price.test.cjs'];
      const saved = evaluateDirectEvidence(first, 'first', SHELL_TOOLS, candidates, [], {
        [flag]: new Set(['call-4']),
      });
      expect(saved.status).toBe('failed_after_edit');
      first.push({
        type: 'custom',
        customType: 'pforge.task',
        data: { id: 'first', directEvidence: saved },
      });
      const retry = makeTaskEntries('retry', [pass(format)]);
      retry[0]!.data = { id: 'retry', resumeOf: 'first' };
      const fixed = makeTaskEntries('fixed', [edit, pass(price)]);
      fixed[0]!.data = { id: 'fixed', resumeOf: 'retry' };
      const read = (id: string) =>
        evaluateDirectEvidence([...first, ...retry, ...fixed], id, SHELL_TOOLS, candidates);
      expect(read('retry')).toMatchObject({
        status: 'failed_after_edit',
        unresolvedFailedCommands: [price],
      });
      expect(read('fixed').status).toBe('passed_after_edit');
    },
  );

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

  it('accepts independent whole-file checks only on the same verified workspace and never clears a tool failure', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-configured-target-'));
    try {
      await writeFile(join(root, 'price.cjs'), '');
      await writeFile(join(root, 'price.test.cjs'), '');
      const task = createExecutionState('Fix price', { workflow: 'direct', mode: 'agent' });
      const workspace = await captureWorkspace(root);
      expect(workspace.digest).toBeTruthy();
      const output = 'ok 1 - target\n# tests 1\n# pass 1\n# fail 0';
      const read = async (
        command: string,
        result = output,
        freshness: 'current' | 'stale' = 'current',
        failing = false,
      ) => {
        task.verification = {
          status: 'passed',
          attempts: 0,
          report: {
            passed: true,
            summary: 'PASS',
            results: [
              { name: 'test', command, output: result, passed: true, exitCode: 0, durationMs: 1 },
            ],
          },
          evidence: { freshness, configHash: 'a'.repeat(64), workspace },
        };
        const entries = makeTaskEntries(task.id, failing ? [edit, fail(price)] : [edit]);
        return collectWebDirectEvidence(root, task, entries, [
          { name: 'bash', sourceInfo: { source: 'builtin' } },
        ]);
      };
      expect(await read('node --test --test-reporter tap ./price.test.cjs')).toMatchObject({
        status: 'passed_after_edit',
        matchedTests: [],
        configuredTests: ['price.test.cjs'],
        testRunsAfterEdit: 0,
        workspaceDigest: workspace.digest,
      });
      for (const command of [
        format,
        'node --check price.cjs',
        'npm test',
        price + ' format.test.cjs',
        price + ' && echo done',
        'node --test --test-name-pattern=target price.test.cjs',
      ]) {
        expect((await read(command)).status).toBe('missing_after_edit');
      }
      expect((await read(price, '# tests 1\n# pass 1\n# fail 0')).status).toBe(
        'missing_after_edit',
      );
      expect(
        (
          await read(
            price,
            'ok 1 - target\nok 2 - another # SKIP\n# tests 2\n# pass 1\n# fail 0\n# skipped 1',
          )
        ).status,
      ).toBe('missing_after_edit');
      expect((await read(price, output, 'stale')).status).toBe('missing_after_edit');
      expect(await read(price, output, 'current', true)).toMatchObject({
        status: 'failed_after_edit',
        unresolvedFailedCommands: [price],
        configuredTests: ['price.test.cjs'],
      });
      await writeFile(join(root, 'price.cjs'), 'changed');
      expect((await read(price)).status).toBe('missing_after_edit');
    } finally {
      await rm(root, { recursive: true, force: true });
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
      expect(priceEvidence(fail(price), run)).toMatchObject({
        status: 'failed_after_edit',
        failedCasesUnconfirmed: true,
      });
    }
    expect(priceEvidence(pass(price), edit)).toMatchObject({
      status: 'missing_after_edit',
      staleAfterPass: true,
      testRunsAfterEdit: 0,
    });
  });

  it.each(['node --test', 'npm test', 'node --test *.test.cjs'])(
    'does not clear a failure by matching a case name across an unspecified set of files in %s',
    (command) => {
      const bad = { ...fail(command), output: 'not ok 1 - total\n# tests 1\n# pass 0\n# fail 1' };
      const rerun = {
        ...pass(command),
        output: 'ok 1 - total\nok 2 - discount # SKIP\n# tests 2\n# pass 1\n# fail 0\n# skipped 1',
      };
      expect(priceEvidence(bad, rerun)).toMatchObject({
        status: 'failed_after_edit',
        failedCasesUnconfirmed: true,
      });
    },
  );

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
