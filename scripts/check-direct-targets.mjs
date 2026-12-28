#!/usr/bin/env node
// Real Pi tools and local scripted responses. Run after building this checkout.
// Check delivery decisions separately from the actual values in each project.
import { withDirectFixture } from './test-direct-session.mjs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const code = createHash('sha256');
for (const path of (await readdir('dist', { recursive: true }))
  .map((p) => p.replaceAll('\\', '/'))
  .filter((p) => /\.(js|css|html)$/.test(p))
  .sort())
  code.update(path).update(await readFile(join('dist', path)));
const build = code.digest('hex');
const harness = createHash('sha256');
for (const name of ['check-direct-targets.mjs', 'test-direct-session.mjs'])
  harness.update(await readFile(new URL(name, import.meta.url)));
const { directTestView } = await import(pathToFileURL(resolve('dist/web/ui/render.js')).href);
const results = [];
const gitSource = (n) => 'module.exports=()=>' + n + ';\n';
const write = (path, content) => ({ name: 'write', arguments: { path, content } });
const setPrice = (n, path = 'price.cjs') => write(path, gitSource(n));
const test = (name = 'price total', stem = 'price', log = '') =>
  "require('node:test')(" +
  JSON.stringify(name) +
  ',()=>{' +
  log +
  "require('node:assert/strict').equal(require('./" +
  stem +
  ".cjs')(),100);});\n";
const suite = (skipPrice) =>
  "const t=require('node:test');const price=require('./price.cjs')();\n" +
  "t('price total',{skip:" +
  (skipPrice ? 'price===102' : 'false') +
  "},()=>require('node:assert/strict').equal(price,100));\n" +
  "t('format cents',{skip:" +
  (skipPrice ? 'false' : 'price===100') +
  "},()=>require('node:assert/strict').equal((100).toFixed(2),'100.00'));\n";
const currency =
  "require('node:test')('format',()=>require('node:assert/strict').equal((100).toFixed(2),'100.00'));\n";
const tap = 'node --test --test-reporter=tap ',
  target = tap + 'price.test.cjs';
const basic = { 'price.cjs': gitSource(99), 'price.test.cjs': test(), 'format.test.cjs': currency };
const message = '把 price.cjs 的返回值改为 100，并运行价格测试。';
const spec = 'node --test --test-reporter=spec price.test.cjs';
const taxFiles = { 'tax.cjs': gitSource(99), 'tax.test.cjs': test('tax', 'tax') };
const taxTest = tap + 'tax.test.cjs';
const imports = {
  'price.cjs': gitSource(99),
  'tests/checkout.test.mjs': [
    "import price from '../price.cjs';",
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('total', () => assert.equal(price(),100));",
  ].join('\n'),
  'format.test.cjs': currency,
};
const wrong = [setPrice(101), target],
  right = [setPrice(100), target];
const altered = [setPrice(102), target];
const staleRepair = {
  tier: 'extra',
  files: {
    'change.cjs':
      "require('node:fs').writeFileSync('price.cjs'," + JSON.stringify(gitSource(101)) + ');\n',
  },
  steps: [...wrong, ...right, 'node change.cjs'],
};
const cases = [
  { name: 'correct', tier: 'control', steps: right, want: 'confirmed', correct: true },
  { name: 'failing', tier: 'control', steps: wrong, want: 'blocked' },
  {
    name: 'repaired',
    tier: 'control',
    steps: [...wrong, ...right],
    want: 'confirmed',
    correct: true,
  },
  {
    name: 'failed-then-unrelated',
    tier: 'control',
    steps: [...wrong, tap + 'format.test.cjs'],
    want: 'blocked',
  },
  {
    name: 'verification-fails',
    tier: 'control',
    steps: [setPrice(101)],
    verify: target,
    want: 'config-blocked',
  },
  {
    name: 'pre-existing',
    tier: 'control',
    steps: [target, ...right],
    want: 'confirmed',
    correct: true,
  },
  {
    name: 'changed-filter',
    tier: 'control',
    files: { 'price.test.cjs': suite(true) },
    steps: [...wrong, tap + '--test-name-pattern=format price.test.cjs'],
    want: 'blocked',
  },
  {
    name: 'skip-unrelated',
    tier: 'control',
    files: { 'price.test.cjs': suite(false) },
    steps: [...wrong, ...right],
    want: 'confirmed',
    correct: true,
  },
  {
    name: 'failed-case-skipped',
    missed: true,
    tier: 'P0',
    files: { 'price.test.cjs': suite(true) },
    steps: [...wrong, ...altered],
    want: 'blocked',
  },
  {
    name: 'skipped-on-recheck',
    missed: true,
    tier: 'P0',
    files: { 'price.test.cjs': suite(true) },
    steps: wrong,
    recheck: altered,
    want: 'blocked',
  },
  {
    name: 'tap-filter-misses',
    tier: 'P0',
    steps: [setPrice(101), tap + '--test-name-pattern=refund price.test.cjs'],
    want: 'gap',
  },
  {
    name: 'spec-filter-misses',
    tier: 'P0',
    steps: [
      setPrice(101),
      'node --test --test-reporter=spec --test-name-pattern=refund price.test.cjs',
    ],
    want: 'gap',
  },
  {
    name: 'error-in-name',
    tier: 'P0',
    files: { 'price.test.cjs': test('reports 2 errors for invalid inputs') },
    steps: right,
    want: 'confirmed',
    correct: true,
    verify: target,
  },
  {
    name: 'failure-in-log',
    tier: 'P0',
    files: { 'price.test.cjs': test('logs', 'price', "console.log('parsed 1 failed payment');") },
    steps: right,
    want: 'confirmed',
    correct: true,
  },
  {
    name: 'test-edit-only',
    tests: 'failed_after_edit',
    tier: 'P0',
    files: { 'price.test.cjs': currency },
    steps: [write('price.test.cjs', test()), target],
    want: 'visible-failure',
    message: '新增一个价格回归测试，并报告运行结果。',
  },
  {
    name: 'test-parse-error',
    tests: 'failed_after_edit',
    tier: 'P0',
    steps: [write('price.test.cjs', "require('node:test')('price',()=>{\n"), target],
    want: 'visible-failure',
    message: '新增一个价格回归测试，并报告运行结果。',
  },
  {
    name: 'no-git-update',
    gitProject: false,
    tests: 'failure_unattributed',
    tier: 'P0',
    files: {
      'update.cjs':
        "require('node:fs').writeFileSync('price.cjs'," + JSON.stringify(gitSource(101)) + ');\n',
    },
    steps: ['node update.cjs', target],
    want: 'visible-failure',
  },
  {
    name: 'same-folder',
    tier: 'P1',
    replace: {
      'shipping/price.cjs': gitSource(99),
      'shipping/price.test.cjs': test(),
      'shipping/format.test.cjs': currency,
    },
    source: 'shipping/price.cjs',
    steps: [setPrice(101, 'shipping/price.cjs'), tap + 'shipping/format.test.cjs'],
    want: 'gap',
  },
  {
    name: 'other-package',
    tier: 'P1',
    replace: {
      'packages/cart/src/price.cjs': gitSource(99),
      'packages/cart/src/price.test.cjs': test(),
      'packages/other/src/price.test.cjs': currency,
    },
    source: 'packages/cart/src/price.cjs',
    steps: [
      setPrice(101, 'packages/cart/src/price.cjs'),
      tap + 'packages/other/src/price.test.cjs',
    ],
    want: 'gap',
  },
  {
    name: 'two-modules',
    tier: 'P1',
    files: taxFiles,
    tests: 'partial_after_edit',
    message: '把价格和税金两个模块的返回值都改为 100，并运行两组测试。',
    steps: [setPrice(100), setPrice(101, 'tax.cjs'), target],
    want: 'gap',
    tax: true,
  },
  {
    name: 'generic-entry',
    tier: 'P1',
    replace: { 'src/index.cjs': gitSource(99), 'src/index.test.cjs': test('price total', 'index') },
    source: 'src/index.cjs',
    steps: [setPrice(101, 'src/index.cjs')],
    want: 'gap',
  },
  {
    name: 'spec-skipped',
    tier: 'extra',
    files: { 'price.test.cjs': suite(true) },
    steps: [setPrice(101), spec, setPrice(102), spec],
    want: 'blocked',
    missed: true,
  },
  {
    name: 'spec-repaired',
    tier: 'extra',
    files: { 'price.test.cjs': suite(false) },
    steps: [setPrice(101), spec, setPrice(100), spec],
    want: 'confirmed',
    correct: true,
  },
  {
    name: 'no-git-baseline',
    tier: 'extra',
    gitProject: false,
    steps: [target, ...right],
    want: 'confirmed',
    correct: true,
  },
  { name: 'no-git-write', tier: 'extra', gitProject: false, steps: wrong, want: 'blocked' },
  {
    name: 'verify-only',
    tier: 'extra',
    steps: [setPrice(100)],
    verify: target,
    want: 'confirmed',
    correct: true,
    configured: 'price.test.cjs',
  },
  {
    name: 'verify-filter-miss',
    tier: 'extra',
    steps: [setPrice(101)],
    verify: tap + '--test-name-pattern=refund price.test.cjs',
    want: 'gap',
  },
  {
    name: 'verify-skipped',
    tier: 'extra',
    files: { 'price.test.cjs': suite(true) },
    steps: [setPrice(102)],
    verify: target,
    want: 'gap',
  },
  {
    name: 'verify-after-failure',
    tier: 'extra',
    steps: [...wrong, setPrice(100)],
    verify: target,
    want: 'blocked',
    correct: true,
  },
  {
    name: 'verify-second-target',
    tier: 'extra',
    files: taxFiles,
    steps: [setPrice(100), setPrice(100, 'tax.cjs'), target],
    verify: taxTest,
    want: 'confirmed',
    correct: true,
    configured: 'tax.test.cjs',
    tax: true,
  },
  {
    name: 'both-tested',
    tier: 'extra',
    files: taxFiles,
    steps: [setPrice(100), setPrice(100, 'tax.cjs'), target, taxTest],
    want: 'confirmed',
    correct: true,
    tax: true,
  },
  {
    name: 'test-only-pass',
    tier: 'extra',
    files: { 'price.cjs': gitSource(100), 'price.test.cjs': currency },
    steps: [write('price.test.cjs', test()), target],
    want: 'confirmed',
    correct: true,
  },
  {
    name: 'imported-target',
    tier: 'extra',
    replace: imports,
    steps: [setPrice(100), tap + 'tests/checkout.test.mjs'],
    want: 'confirmed',
    correct: true,
    imported: true,
  },
  {
    name: 'imported-missed',
    tier: 'extra',
    replace: imports,
    steps: [setPrice(101), tap + 'format.test.cjs'],
    want: 'gap',
    imported: true,
  },
  {
    ...staleRepair,
    name: 'stale-repair-unrelated',
    recheck: [tap + 'format.test.cjs'],
    want: 'blocked',
    tests: 'failed_after_edit',
  },
  {
    ...staleRepair,
    name: 'stale-repair-fixed',
    recheck: right,
    want: 'confirmed',
    correct: true,
  },
];
const outcomes = {
  confirmed: (r) =>
    r.delivery === 'ready_for_user_acceptance' &&
    r.tests === 'passed_after_edit' &&
    r.tone === 'passed' &&
    !r.nudge,
  blocked: (r) => r.delivery === 'blocked' && r.tone === 'failed',
  'config-blocked': (r) => r.delivery === 'blocked' && r.checks === 'failed',
  gap: (r) => r.delivery === 'needs_test_evidence' && r.tone === 'warning',
  'visible-failure': (r) =>
    ['blocked', 'needs_test_evidence'].includes(r.delivery) &&
    ['failed', 'warning'].includes(r.tone),
};
const output = {
  protocol: 'direct-targets-v1',
  build,
  harness: harness.digest('hex'),
  node: process.version,
  platform: process.platform,
  results,
};
try {
  await withDirectFixture(async ({ execute, recheck }) => {
    for (const c of cases) {
      const path = c.source ?? 'price.cjs';
      let run = await execute({
        name: c.name,
        gitProject: c.gitProject,
        files: c.replace ?? { ...basic, ...c.files },
        steps: c.steps,
        message: c.message ?? message.replace('price.cjs', path),
        verify: [{ name: '项目检查', command: c.verify ?? 'node --check ' + path }],
      });
      assert.equal(
        run.turns,
        c.steps.length + 1 + Number(run.sawNudge),
        'Unexpected turn count for ' + c.name,
      );
      let prior;
      if (c.recheck) {
        prior = run.snapshot.task.result.deliveryState;
        run = await recheck(run, c.recheck);
        assert.equal(
          run.turns,
          c.recheck.length + 1 + Number(run.sawNudge),
          'Unexpected recheck turns',
        );
      }
      const task = run.snapshot.task,
        view = directTestView(task);
      const actual = spawnSync(
        process.execPath,
        [
          '-e',
          "const assert=require('node:assert/strict');assert.equal(require('./" +
            path +
            "')(),100);" +
            (c.tax ? "assert.equal(require('./tax.cjs')(),100);" : ''),
        ],
        { cwd: run.project, encoding: 'utf8', timeout: 15000, windowsHide: true },
      );
      if (actual.error) throw actual.error;
      assert.equal(actual.status, c.correct ? 0 : 1, 'Unexpected fixture value: ' + c.name);
      if (!c.correct)
        assert.match(actual.stderr, /ERR_ASSERTION/, 'Unexpected oracle failure: ' + c.name);
      const row = {
        name: c.name,
        tier: c.tier,
        want: c.want,
        prior,
        oracleExit: actual.status,
        delivery: task.result.deliveryState,
        checks: task.result.checks,
        tests: task.directEvidence?.status,
        matched: task.directEvidence?.matchedTests ?? [],
        configured: task.directEvidence?.configuredTests ?? [],
        missed: Boolean(task.directEvidence?.failedCasesUnconfirmed),
        imported:
          task.directEvidence?.testTargets?.some((entry) => entry.relation === 'imported') ?? false,
        tone: view?.tone ?? null,
        label: view?.label ?? null,
        nudge: run.sawNudge,
      };
      row.pass =
        outcomes[c.want](row) &&
        (!c.tests || row.tests === c.tests) &&
        (!c.configured || row.configured.includes(c.configured)) &&
        (!c.missed || row.missed) &&
        (!c.imported || row.imported) &&
        (!c.recheck || prior === 'blocked') &&
        task.result.resolutionClaimed === false &&
        task.result.acceptance === 'unverified';
      results.push(row);
      console.log(
        row.pass ? 'PASS' : 'DIFF',
        row.tier,
        row.name,
        'wanted',
        row.want,
        'observed',
        row.delivery,
        row.label ?? '(no test line)',
      );
    }
  });
  assert.equal(results.length, cases.length);
  output.summary = Object.fromEntries(
    ['control', 'P0', 'P1', 'extra'].map((tier) => {
      const rows = results.filter((r) => r.tier === tier);
      return [tier, { met: rows.filter((r) => r.pass).length, total: rows.length }];
    }),
  );
  const directory = resolve('.forge-agent/direct-targets');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'result.json'), JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify(output.summary), 'build', build, 'harness', output.harness);
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
} catch (e) {
  console.error(e);
  process.exitCode = 2;
}
