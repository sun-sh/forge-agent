import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildAffectedTestCommand,
  detectProjectTestRunner,
  summarizeTestOutput,
} from '../src/verification/auto-verify.js';

describe('zero-config affected test runner & output summarizer', () => {
  it('detects vitest, jest, pytest, and go-test runners and builds scoped commands', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-auto-verify-'));
    try {
      await mkdir(join(root, 'vitest-app'), { recursive: true });
      await writeFile(
        join(root, 'vitest-app', 'package.json'),
        JSON.stringify({ devDependencies: { vitest: '^5.0.0' } }),
      );
      expect(detectProjectTestRunner(join(root, 'vitest-app'), ['tests/foo.test.ts'])).toBe('vitest');
      expect(
        buildAffectedTestCommand(join(root, 'vitest-app'), ['tests/foo.test.ts', 'tests/bar.test.ts']),
      ).toEqual({
        runner: 'vitest',
        files: ['tests/foo.test.ts', 'tests/bar.test.ts'],
        command: 'npx vitest run tests/foo.test.ts tests/bar.test.ts',
      });

      await mkdir(join(root, 'py-app'), { recursive: true });
      await writeFile(join(root, 'py-app', 'pyproject.toml'), '[tool.pytest.ini_options]\n');
      expect(
        buildAffectedTestCommand(join(root, 'py-app'), ['tests/test_domain_std.py']),
      ).toEqual({
        runner: 'pytest',
        files: ['tests/test_domain_std.py'],
        command: 'python -m pytest -q tests/test_domain_std.py',
      });

      await mkdir(join(root, 'go-app', 'pkg', 'math'), { recursive: true });
      await writeFile(join(root, 'go-app', 'go.mod'), 'module example.com/app\n');
      expect(
        buildAffectedTestCommand(join(root, 'go-app'), ['pkg/math/add_test.go']),
      ).toEqual({
        runner: 'go-test',
        files: ['pkg/math/add_test.go'],
        command: 'go test ./pkg/math',
      });

      await mkdir(join(root, 'django-app', 'tests', 'migrations'), { recursive: true });
      await writeFile(join(root, 'django-app', 'tests', 'runtests.py'), '#!/usr/bin/env python\n');
      await writeFile(join(root, 'django-app', 'setup.cfg'), '[metadata]\nname = Django\n');
      expect(
        buildAffectedTestCommand(join(root, 'django-app'), [
          'tests/migrations/test_writer.py',
          'tests/migrations/test_optimizer.py',
        ]),
      ).toEqual({
        runner: 'django-test',
        files: ['tests/migrations/test_writer.py', 'tests/migrations/test_optimizer.py'],
        command: 'python tests/runtests.py migrations.test_writer migrations.test_optimizer',
      });

      await mkdir(join(root, 'unittest-app', 'tests'), { recursive: true });
      await writeFile(join(root, 'unittest-app', 'setup.py'), 'from setuptools import setup\n');
      expect(
        buildAffectedTestCommand(join(root, 'unittest-app'), ['tests/test_core.py']),
      ).toEqual({
        runner: 'unittest',
        files: ['tests/test_core.py'],
        command: 'python -m unittest tests/test_core.py',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('condenses verbose test logs while preserving failure tracebacks and tail summary', () => {
    const noise = Array.from({ length: 200 }, (_, i) => `PASS test_ok_${i} (1ms)`).join('\n');
    const failure = [
      'FAIL tests/app.test.ts > handles edge case',
      'AssertionError: expected 42 to be 43',
      '    at tests/app.test.ts:18:10',
    ].join('\n');
    const tail = 'Test Files  1 failed | 199 passed (200)\nTests  1 failed | 199 passed (200)';
    const full = `${noise}\n${failure}\n${noise}\n${tail}`;

    const summary = summarizeTestOutput(full, 1200);
    expect(summary.length).toBeLessThanOrEqual(1400);
    expect(summary).toContain('Forge test output summary');
    expect(summary).toContain('AssertionError: expected 42 to be 43');
    expect(summary).toContain('1 failed | 199 passed');
  });
});
