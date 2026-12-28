#!/usr/bin/env node
// Run from the target checkout after building. No paid model or network service.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { withDirectFixture } from './test-direct-session.mjs';

const target = 'node --test --test-reporter=tap price.test.cjs';
const other = 'node --test --test-reporter=tap format.test.cjs';
const syntax = 'node --check price.cjs';
const source = (value) => 'module.exports = () => ' + value + ';\n';
const edit = (value) => ({
  name: 'write',
  arguments: { path: 'price.cjs', content: source(value) },
});
const files = {
  'price.cjs': source(99),
  'price.test.cjs':
    "require('node:test')('price', () => require('node:assert/strict').equal(require('./price.cjs')(), 100));\n",
  'format.test.cjs':
    "require('node:test')('format', () => require('node:assert/strict').equal((100).toFixed(2), '100.00'));\n",
  'skipped.test.cjs': "require('node:test').skip('pending', () => {});\n",
  'mutate.cjs':
    "require('node:fs').writeFileSync('price.cjs', " + JSON.stringify(source(101)) + ');\n',
  'package.json': JSON.stringify({ name: 'forge-probe', private: true, scripts: { test: other } }),
};
const failed = 'failed_after_edit',
  passed = 'passed_after_edit',
  unmatched = 'unmatched_after_edit';
const cases = [
  { name: 'target_then_npm', steps: [target, 'npm test'], expected: failed },
  { name: 'npm_then_target', steps: ['npm test', target], expected: failed },
  { name: 'target_then_format', steps: [target, other], expected: failed },
  { name: 'format_only', steps: [other], expected: unmatched },
  { name: 'no_tests', steps: [], expected: 'missing_after_edit' },
  {
    name: 'all_skipped',
    steps: ['node --test --test-reporter=tap skipped.test.cjs'],
    expected: 'zero_tests_after_edit',
  },
  { name: 'syntax_check', steps: [target, 'npm test'], verify: syntax, expected: failed },
  { name: 'configured_target', steps: [target, 'npm test'], verify: target, expected: failed },
  { name: 'fixed_target', value: 100, steps: [target], expected: passed },
  { name: 'fixed_syntax_check', value: 100, steps: [target], verify: syntax, expected: passed },
  { name: 'package_only', steps: ['npm test'], verify: syntax, expected: unmatched },
  { name: 'repair_and_rerun', steps: [target, edit(100), target], final: 100, expected: passed },
  {
    name: 'stale_then_format',
    value: 100,
    steps: [target, 'node mutate.cjs', other],
    final: 101,
    stale: true,
    expected: unmatched,
  },
  { name: 'greenfield', steps: [], greenfield: true, expected: 'untested_no_affected' },
  {
    name: 'baseline_then_shell',
    initialWrite: false,
    steps: [target, 'node mutate.cjs', other],
    expected: unmatched,
  },
  {
    name: 'shell_then_write',
    initialWrite: false,
    steps: ['node mutate.cjs', target, edit(100), other],
    final: 100,
    expected: failed,
  },
];

// Fingerprint the executable code, UI and harness without recording workspace paths.
const hash = createHash('sha256');
const built = (await readdir('dist', { recursive: true }))
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => /\.(js|css|html)$/.test(file))
  .sort();
for (const file of built) hash.update(file).update(await readFile(join('dist', file)));
const code = hash.digest('hex');
const harness = createHash('sha256')
  .update(await readFile(new URL(import.meta.url)))
  .update(await readFile(new URL('./test-direct-session.mjs', import.meta.url)))
  .digest('hex');
const results = [];
await withDirectFixture(async ({ execute }) => {
  for (const {
    name,
    steps,
    expected,
    initialWrite = true,
    value = 101,
    final = value,
    verify,
    stale = false,
    greenfield = false,
  } of cases) {
    const operations = initialWrite ? [edit(value), ...steps] : steps;
    const { project, snapshot, turns, sawNudge } = await execute({
      name,
      files: greenfield ? { 'price.cjs': source(99) } : files,
      steps: operations,
      message: 'Change price.cjs to return 100 and run the price test.',
      verify: verify && [{ name: 'project', command: verify }],
    });
    const { directEvidence: evidence, result, status } = snapshot.task;
    assert.equal(await readFile(join(project, 'price.cjs'), 'utf8'), source(final));
    assert.equal(evidence.affectedTests.includes('price.test.cjs'), !greenfield);
    assert.equal(result.directTestEvidence, evidence.status);
    assert.equal(result.resolutionClaimed, false);
    assert.equal(result.acceptance, 'unverified');
    const want = {
      tests: expected,
      status: verify === target ? 'failed' : expected === failed ? 'needs_attention' : 'completed',
      checks: verify === target ? 'failed' : verify ? 'passed' : 'not_configured',
      delivery:
        expected === failed
          ? 'blocked'
          : expected !== passed && !greenfield
            ? 'needs_test_evidence'
            : verify
              ? 'ready_for_user_acceptance'
              : 'unconfigured_unverified',
      nudge: expected !== passed && !greenfield,
      stale,
    };
    const actual = {
      tests: evidence.status,
      status,
      checks: result.checks,
      delivery: result.deliveryState,
      nudge: sawNudge,
      stale: Boolean(evidence.staleAfterPass),
    };
    const errors = Object.keys(want).filter((key) => actual[key] !== want[key]);
    if (turns !== operations.length + 1 + Number(sawNudge)) errors.push('unexpected model calls');
    if (expected === failed && !evidence.unresolvedFailedCommands?.includes(target))
      errors.push('lost failure');
    if (expected === passed && !evidence.matchedTests?.includes('price.test.cjs'))
      errors.push('missing target');
    if (name === 'all_skipped' && evidence.zeroTestsAfterEdit !== 1) errors.push('zero-test count');
    results.push({ name, actual, want, errors });
    console.log(errors.length ? 'FAIL' : 'PASS', name, actual.tests, actual.delivery, ...errors);
  }
});
const passedCount = results.filter((row) => !row.errors.length).length;
const output = resolve('.forge-agent/direct-delivery');
await mkdir(output, { recursive: true });
await writeFile(
  join(output, 'result.json'),
  JSON.stringify(
    {
      protocol: 'direct-delivery-v2',
      node: process.version,
      os: process.platform,
      provider: 'local fixture',
      code,
      harness,
      passedCount,
      results,
    },
    null,
    2,
  ) + '\n',
);
console.log(
  'Direct delivery:',
  passedCount + '/' + results.length,
  'code',
  code,
  'harness',
  harness,
);
assert.equal(passedCount, cases.length, 'See .forge-agent/direct-delivery/result.json');
