#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Each browser fixture owns its environment and runs in a separate process.
// Keep the aggregate non-passing until both processes have exited successfully.
const output = resolve('.forge-agent/web-audit');
const save = (name, data) =>
  writeFile(join(output, name + '.json'), JSON.stringify(data, null, 2) + '\n');
const summary = { passed: false, checks: [], screenshots: [] };
function run(script) {
  console.log('== ' + script + ' ==');
  execFileSync(process.execPath, [join('scripts', script)], { stdio: 'inherit', windowsHide: true });
}

await mkdir(output, { recursive: true });
await save('result', { ...summary, stage: 'build' });
// A retry must supply fresh reports even if a process exits with zero.
await save('workspace', { passed: false });
await save('delivery', { passed: false });
run('build.mjs');
for (const [stage, script] of [
  ['workspace', 'check-web-ui.mjs'],
  ['delivery', 'check-delivery-ui.mjs'],
]) {
  await save('result', { ...summary, stage });
  run(script);
  const report = JSON.parse(await readFile(join(output, stage + '.json'), 'utf8'));
  assert.equal(report.passed, true, 'Missing passing report for ' + stage);
  assert.ok(Array.isArray(report.checks) && report.checks.length, 'No checks for ' + stage);
  assert.ok(Array.isArray(report.screenshots) && report.screenshots.length, 'No screenshots for ' + stage);
  summary.checks.push(...report.checks);
  summary.screenshots.push(...report.screenshots);
}
await save('result', { ...summary, stage: 'complete', passed: true });
console.log('Web suite passed with ' + summary.checks.length + ' checks and ' + summary.screenshots.length + ' screenshots.');
