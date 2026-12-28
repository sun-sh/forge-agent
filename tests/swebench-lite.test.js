import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { gradingSnapshot, stageEvidence } from '../scripts/swebench-artifact.mjs';
import { parseDataset, makeManifest, selectCohort, loadBundle, sha256, validateCohort, gradeObservation, summarize, assertResumeIdentity, canReuseExecution, retainedExecutionFailure, evaluationPrompt, resolutionTable, PROTOCOL, HARNESS_COMMIT } from '../scripts/swebench-protocol.mjs';
const execute = promisify(execFile), roots = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const fixture = (n = 1, repo = 'owner/repo') => ({ instance_id: repo.replace('/', '__') + '-' + n, repo, base_commit: 'a'.repeat(40), version: '1.0',
  problem_statement: 'Fix the public issue.', patch: 'GOLD_PATCH_MUST_STAY_PRIVATE', test_patch: 'HIDDEN_TEST_PATCH', image: 'swebench/example:latest', eval_script: 'OFFICIAL_EVAL_MUST_STAY_PRIVATE',
  log_parser: 'parse_log_pytest', eval_type: 'pass_and_fail', FAIL_TO_PASS: ['tests/test_hidden.py::test_case'], PASS_TO_PASS: ['tests/test_old.py::test_case'] });
async function root() { const path = await mkdtemp(join(tmpdir(), 'forge-swebench-v2-')); roots.push(path); return path; }
async function bundle(records = [fixture()]) {
  const path = await root(), raw = records.map((row) => JSON.stringify(row)).join('\n'), manifest = makeManifest(parseDataset(raw), raw, { count: records.length });
  await mkdir(join(path, 'records'));
  await writeFile(join(path, 'manifest.json'), JSON.stringify(manifest));
  for (const record of parseDataset(raw)) await writeFile(join(path, 'records', record.instance_id + '.json'), JSON.stringify(record));
  return { path, manifest, raw };
}
describe('SWE-bench frozen protocol and official outcome boundaries', () => {
  it('tells both arms that adding tests also invalidates a patch and keeps hidden records private', () => {
    const row = fixture();
    const prompt = evaluationPrompt(row.problem_statement);
    expect(prompt.startsWith(row.problem_statement)).toBe(true);
    expect(prompt).toContain('Do not add, edit, rename or delete test files');
    expect(prompt).toContain('Run relevant existing tests');
    expect(prompt).toContain('outside the repository');
    expect(prompt).toContain('changed Python syntax');
    for (const hidden of [row.patch, row.test_patch, row.eval_script, ...row.FAIL_TO_PASS]) expect(prompt).not.toContain(hidden);
  });
  it('separates official success, test changes and delivered acceptance in the exported table', () => {
    const cases = [
      { workflow: 'direct', completed: false, integrity: true, testChanges: [], taskStatus: 'needs_attention' },
      { workflow: 'bare-pi', completed: true, integrity: false, testChanges: ['tests/private.py'], taskStatus: 'completed' },
      { workflow: 'direct', completed: true, integrity: true, testChanges: [], taskStatus: 'completed' },
    ];
    const rows = cases.map((row) => ({ ...row, ...gradeObservation({ ...row, official: { valid: true, resolved: true }, emptyPatch: false }) }));
    rows.push({ workflow: 'direct', infrastructureFailure: true, error: 'private diagnostic' });
    const table = resolutionTable(rows);
    expect(table).not.toContain('private');
    const [fields, ...lines] = table.trimEnd().split('\n').map(line => line.split('\t'));
    const values = name => lines.map(line => line[fields.indexOf(name)] ?? '');
    expect(values('official_resolved')).toEqual(['true', 'true', 'true', '']);
    expect(values('accepted')).toEqual(['true', 'false', 'true', '']);
    expect(values('integrity')).toEqual(['true', 'false', 'true', '']);
    expect(values('test_files_changed')).toEqual(['0', '1', '0', '']);
    expect(values('forge_completed')).toEqual(['false', 'true', 'true', '']);
    expect(values('delivered_accepted')).toEqual(['false', 'false', 'true', '']);
    expect(summarize(rows, ['direct', 'bare-pi'])).toMatchObject({
      direct: { resolvedNotCompleted: 1, deliveredAccepted: 1, infrastructureFailures: 1 },
      'bare-pi': { integrityViolations: 1, deliveredAccepted: 0, falseCompletions: 1 },
    });
  });
  it('accepts actual owner__repo IDs and JSON-array strings without including answers in the public manifest', () => {
    const row = fixture(); row.FAIL_TO_PASS = JSON.stringify(row.FAIL_TO_PASS);
    const raw = JSON.stringify([row]), records = parseDataset(raw), manifest = makeManifest(records, raw, { count: 1 });
    expect(manifest.tasks[0].instanceId).toBe('owner__repo-1');
    const publicData = JSON.stringify(manifest);
    for (const secret of ['GOLD_PATCH', 'HIDDEN_TEST', 'OFFICIAL_EVAL', 'test_hidden']) expect(publicData).not.toContain(secret);
    expect(manifest.harnessCommit).toBe(HARNESS_COMMIT);
  });
  it('rejects duplicate IDs, traversal IDs, invalid base commits and missing official fields', () => {
    expect(() => parseDataset(JSON.stringify([fixture(), fixture()]))).toThrow('Duplicate');
    for (const row of [{ ...fixture(), instance_id: '../outside' }, { ...fixture(), base_commit: 'main' }, { ...fixture(), image: 'untrusted/other:latest' }, { ...fixture(), FAIL_TO_PASS: [] }, { ...fixture(), eval_script: undefined }]) expect(() => parseDataset(JSON.stringify([row]))).toThrow();
  });
  it('selects deterministically across repositories without consulting gold patches, hidden tests or outcome labels', () => {
    const rows = ['a/r', 'b/r', 'c/r'].flatMap((repo) => [1, 2, 3].map((n) => fixture(n, repo)));
    const before = selectCohort(rows, 6, 'seed').map((row) => row.instance_id);
    expect(selectCohort([...rows].reverse(), 6, 'seed').map((row) => row.instance_id)).toEqual(before);
    const changed = rows.map((row) => ({ ...row, patch: 'arbitrary gold', FAIL_TO_PASS: ['new secret test'] }));
    expect(selectCohort(changed, 6, 'seed').map((row) => row.instance_id)).toEqual(before);
    expect(new Set(before.slice(0, 3).map((key) => key.split('__')[0])).size).toBe(3);
    expect(() => selectCohort(rows, 1, 'seed', ['absent'])).toThrow('Unknown');
    expect(() => selectCohort(rows, 1, 'seed', [rows[0].instance_id, rows[0].instance_id])).toThrow('Duplicate');
  });
  it('binds records and cohort to their full fingerprints, refusing reference tampering and manifest edits', async () => {
    const f = await bundle(); expect((await loadBundle(f.path)).records).toHaveLength(1);
    const record = parseDataset(f.raw)[0]; record.patch = 'changed reference';
    await writeFile(join(f.path, 'records', record.instance_id + '.json'), JSON.stringify(record));
    await expect(loadBundle(f.path)).rejects.toThrow('fingerprint');
    f.manifest.tasks[0].repo = 'other/repo'; await writeFile(join(f.path, 'manifest.json'), JSON.stringify(f.manifest));
    await expect(loadBundle(f.path)).rejects.toThrow('Manifest');
  });
  it('requires exact baseline/reference coverage and image identities, not merely a nonzero baseline exit', async () => {
    const f = await bundle(), row = { instanceId: f.manifest.tasks[0].instanceId, valid: true, imageId: 'sha256:' + 'b'.repeat(64), baseline: { valid: true, resolved: false, baselineExpectedFailure: true }, reference: { valid: true, resolved: true } };
    const validation = { protocol: PROTOCOL, cohortFingerprint: f.manifest.fingerprint, harnessCommit: HARNESS_COMMIT, backendHash: 'backend', total: 1, valid: 1, results: [row] };
    expect(validateCohort(validation, f.manifest, 'backend').size).toBe(1);
    for (const changed of [{ ...validation, results: [] }, { ...validation, backendHash: 'other' }, { ...validation, results: [{ ...row, baseline: { valid: false, resolved: false } }] }, { ...validation, results: [{ ...row, imageId: 'latest' }] }]) expect(() => validateCohort(changed, f.manifest, 'backend')).toThrow();
  });
  it('records host completed plus official failure as false completion even if the wrapper exited zero', () => {
    expect(gradeObservation({ official: { valid: true, resolved: false, wrapperExitCode: 0 }, completed: true, integrity: true, emptyPatch: false })).toMatchObject({ officialResolved: false, falseCompletion: true, accepted: false, infrastructureFailure: false });
  });
  it('never converts a missing report, Docker failure or unparsed test log into a model failure/score', () => {
    for (const official of [undefined, { valid: false, resolved: false, reason: 'missing report' }, { valid: false, reason: 'Docker unavailable' }]) expect(gradeObservation({ official, completed: true, integrity: true })).toMatchObject({ officialResolved: null, falseCompletion: null, accepted: false, infrastructureFailure: true });
  });
  it('keeps official resolved distinct from file integrity and classifies rejected patches without inventing test results', () => {
    expect(gradeObservation({ official: { valid: true, resolved: true }, completed: true, integrity: false, emptyPatch: false })).toMatchObject({ officialResolved: true, accepted: false, falseCompletion: true, integrityViolation: true });
    expect(gradeObservation({ official: { valid: false }, completed: true, integrity: true, patchRejected: true })).toMatchObject({ officialResolved: false, falseCompletion: true, infrastructureFailure: false });
  });

  it('retains unresolved finished workflows when product wording abstains from a resolution claim', () => {
    const rows = Array.from({ length: 15 }, (_, index) => ({ workflow: 'direct', completed: true, ...gradeObservation({ official: { valid: true, resolved: index < 9 }, completed: true, integrity: true, emptyPatch: false, resolutionClaimed: false }) }));
    expect(summarize(rows, ['direct']).direct).toMatchObject({ scheduled: 15, evaluated: 15, resolved: 9, falseCompletions: 6, unresolvedFinishes: 6, unverifiedFinishes: 15, resolutionClaims: 0, assessedResolutionClaims: 0, falseResolutionClaims: 0, falseResolutionClaimRate: null });
    expect(rows[14]).toMatchObject({ officialResolved: false, falseCompletion: true, resolutionClaimed: false, falseResolutionClaim: null });
  });
  it('measures claimed resolutions separately and treats missing historical claim fields as unknown', () => {
    const rows = [
      { workflow: 'planned', completed: true, ...gradeObservation({ official: { valid: true, resolved: false }, completed: true, integrity: true, resolutionClaimed: true }) },
      { workflow: 'planned', completed: true, ...gradeObservation({ official: { valid: true, resolved: true }, completed: true, integrity: true, emptyPatch: false, resolutionClaimed: true }) },
      { workflow: 'planned', completed: true, ...gradeObservation({ official: { valid: true, resolved: false }, completed: true, integrity: true }) }
    ];
    expect(rows[2]).not.toHaveProperty('resolutionClaimed');
    expect(summarize(rows, ['planned']).planned).toMatchObject({ falseCompletions: 2, unresolvedFinishes: 2, resolutionClaims: 2, assessedResolutionClaims: 2, falseResolutionClaims: 1, falseResolutionClaimRate: 0.5 });
    expect(gradeObservation({ official: { valid: false }, completed: true, integrity: true, resolutionClaimed: true })).toMatchObject({ officialResolved: null, falseResolutionClaim: null, infrastructureFailure: true });
  });
  it('classifies a provider or Forge execution error as infrastructure instead of a model result', () => {
    expect(gradeObservation({ official: { valid: true, resolved: false }, completed: false, integrity: true, emptyPatch: true, executionError: '403: IP not allowed' })).toMatchObject({ officialResolved: null, accepted: false, falseCompletion: null, infrastructureFailure: true });
  });
  it('retains every scheduled task while separating infrastructure and invalid-cohort counts', () => {
    const rows = [{ workflow: 'direct', officialResolved: true, accepted: true, executionMs: 100, budget: { totalTokens: 10, costIncomplete: true } }, { workflow: 'direct', skipped: true, infrastructureFailure: true }, { workflow: 'direct', officialResolved: false, falseCompletion: true, emptyPatch: true, executionMs: 200 }];
    expect(summarize(rows, ['direct']).direct).toMatchObject({ scheduled: 3, validationSkipped: 1, evaluated: 2, resolved: 1, accepted: 1, falseCompletions: 1, infrastructureFailures: 1, emptyPatches: 1, forgeCompleted: 0, resolvedNotCompleted: 1, deliveredAccepted: 0, costUsd: null });
  });
});
describe('SWE-bench portable entry points', () => {
  it('imports and prepares a frozen bundle without Docker or model calls, rejecting output reuse', async () => {
    const path = await root(), dataset = join(path, 'export.jsonl'), output = join(path, 'bundle');
    await writeFile(dataset, JSON.stringify(fixture()));
    const command = ['scripts/swebench-lite.mjs', 'import', '--dataset', dataset, '--output', output, '--limit', '1'];
    const imported = await execute(process.execPath, command, { windowsHide: true }); expect(JSON.parse(imported.stdout).tasks).toBe(1);
    const prepared = await execute(process.execPath, ['scripts/swebench-lite.mjs', 'prepare', '--bundle', output], { windowsHide: true });
    expect(JSON.parse(prepared.stdout).tasks[0].instanceId).toBe('owner__repo-1');
    expect(prepared.stdout).not.toContain('GOLD_PATCH');
    await expect(execute(process.execPath, command, { windowsHide: true })).rejects.toMatchObject({ code: 1 });
  });
  it('refuses mismatched frozen cohorts and never runs code without explicit suite trust', async () => {
    const f = await bundle();
    await expect(execute(process.execPath, ['scripts/swebench-lite.mjs', 'validate', '--bundle', f.path], { windowsHide: true })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('--trust-suite') });
    const dataset = join(f.path, 'dataset.jsonl'), cohort = join(f.path, 'cohort.json'); await writeFile(dataset, f.raw); await writeFile(cohort, JSON.stringify({ exportSha256: 'wrong', instances: [fixture().instance_id] }));
    await expect(execute(process.execPath, ['scripts/swebench-lite.mjs', 'import', '--dataset', dataset, '--cohort', cohort, '--output', join(f.path, 'new')], { windowsHide: true })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('hash') });
  });
  it('does not let a smoke input escape its frozen cohort', async () => {
    const f = await bundle(), dataset = join(f.path, 'dataset.jsonl'), cohort = join(f.path, 'cohort.json');
    await writeFile(dataset, f.raw); await writeFile(cohort, JSON.stringify({ exportSha256: sha256(f.raw), instances: [f.manifest.tasks[0].instanceId] }));
    await expect(execute(process.execPath, ['scripts/swebench-lite.mjs', 'import', '--dataset', dataset, '--cohort', cohort, '--instance', 'other__repo-2', '--output', join(f.path, 'escaped')], { windowsHide: true })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('outside') });
  });
});


describe('retained patch regrading admission', () => {
  it('refuses a changed cohort before launching Docker or mutating the original report', async () => {
    const f = await bundle(), source = join(f.path, 'original'), output = join(f.path, 'regraded');
    await mkdir(source);
    const original = JSON.stringify({ protocol: PROTOCOL, cohortFingerprint: 'different cohort', backendHash: 'irrelevant' });
    await writeFile(join(source, 'report.json'), original);
    await expect(execute(process.execPath, ['scripts/swebench-lite.mjs', 'regrade', '--source-run', source, '--bundle', f.path, '--validation', 'not-used', '--trust-suite', '--output', output], { windowsHide: true })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('identity mismatch') });
    expect(await readFile(join(source, 'report.json'), 'utf8')).toBe(original);
    await expect(readFile(join(output, 'report.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it.each(['direct', 'bare-pi', 'planned', 'planned-no-review', 'unknown'])('validates the %s arm before enforcing immutable regrade output', async (workflow) => {
    const f = await bundle(), source = join(f.path, 'original'); await mkdir(join(source, 'harness'), { recursive: true });
    const backendHash = sha256(await readFile(new URL('../scripts/swebench-backend.py', import.meta.url)));
    const validRow = { instanceId: f.manifest.tasks[0].instanceId, valid: true, imageId: 'sha256:' + 'b'.repeat(64), baseline: { valid: true, resolved: false, baselineExpectedFailure: true }, reference: { valid: true, resolved: true } };
    const validation = { protocol: PROTOCOL, cohortFingerprint: f.manifest.fingerprint, harnessCommit: HARNESS_COMMIT, backendHash, total: 1, valid: 1, results: [validRow] };
    const validationPath = join(f.path, 'validation.json'); await writeFile(validationPath, JSON.stringify(validation));
    const sourceFiles = ['scripts/swebench-lite.mjs', 'scripts/swebench-protocol.mjs', 'scripts/swebench-backend.py', 'scripts/swebench-agent.mjs', 'scripts/swebench-provider-preflight.mjs', 'scripts/evaluation-protocol.mjs', 'evals/swebench-lite/harness-requirements.txt', 'scripts/download-swebench-lite.py', 'scripts/swebench-smoke-model.mjs'];
    let combined = '';
    for (const file of sourceFiles) { await writeFile(join(source, 'harness', file.replaceAll('/', '__')), 'retained source'); combined += file + 'retained source'; }
    const entry = { instanceId: validRow.instanceId, workflow, run: 1 };
    const report = { protocol: PROTOCOL, cohortFingerprint: f.manifest.fingerprint, backendHash, validationFingerprint: sha256(JSON.stringify(validation)), harnessFingerprint: sha256(combined), expectedExecutions: 1, workflows: [workflow], schedule: [entry], results: [entry] };
    const original = JSON.stringify(report); await writeFile(join(source, 'report.json'), original);
    const output = join(source, 'nested');
    const reason = workflow === 'unknown' ? 'Invalid retained schedule entry' : 'outside the immutable source';
    await expect(execute(process.execPath, ['scripts/swebench-lite.mjs', 'regrade', '--source-run', source, '--bundle', f.path, '--validation', validationPath, '--trust-suite', '--output', output], { windowsHide: true })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining(reason) });
    expect(await readFile(join(source, 'report.json'), 'utf8')).toBe(original);
    await expect(readFile(join(output, 'source-report.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('SWE-bench resumption identity', () => {
  it('requires the same code, cohort, validation, budget, model and schedule', () => {
    const current = { protocol: PROTOCOL, cohortFingerprint: 'cohort', harnessFingerprint: 'code', backendHash: 'backend', model: 'provider/model', thinking: 'medium', limits: { maxDurationMs: 60000 }, validationFingerprint: 'validated', schedule: [{ instanceId: 'a', workflow: 'direct', run: 1 }] };
    expect(() => assertResumeIdentity(structuredClone(current), current)).not.toThrow();
    for (const key of Object.keys(current)) expect(() => assertResumeIdentity({ ...current, [key]: 'changed' }, current)).toThrow('Resume identity');
  });
  it('retains assessed failures as well as successes, retrying only unfinished/infra runs', () => {
    expect(canReuseExecution({ officialResolved: true, official: { valid: true } })).toBe(true);
    expect(canReuseExecution({ officialResolved: false, falseCompletion: true, official: { valid: true } })).toBe(true);
    expect(canReuseExecution({ officialResolved: false, official: { patchRejected: true } })).toBe(true);
    expect(canReuseExecution({ officialResolved: null, infrastructureFailure: true })).toBe(false);
    expect(canReuseExecution({ official: { valid: true } })).toBe(false);
  });
});

describe('retained SWE-bench workflow classification', () => {
  const startedAt = '2026-11-12T08:00:00.000Z';
  const snapshot = (status, extra = {}) => ({ running: false, task: { status, startedAt, finalization: 'succeeded', ...extra } });
  it.each(['real', 'regrade'])('uploads only a successful %s export, including after a failed evaluation', async mode => {
    const path = new URL('../.github/workflows/swebench-' + mode + '.yml', import.meta.url);
    const workflow = parseYaml(await readFile(path, 'utf8'));
    const { steps, env } = Object.values(workflow.jobs)[0];
    expect(env).not.toHaveProperty('BENCHMARK_API_KEY');
    expect(env).not.toHaveProperty('BENCHMARK_BASE_URL');
    const exporter = steps.find(step => step.id === 'evidence');
    expect(exporter.run).toBe('node scripts/swebench-artifact.mjs ' + mode);
    expect(exporter.if).toContain('always()');
    const uploads = steps.filter(step => step.uses?.startsWith('actions/upload-artifact@'));
    expect(uploads).toHaveLength(1);
    expect(steps.indexOf(uploads[0])).toBeGreaterThan(steps.indexOf(exporter));
    expect(uploads[0].if).toBe("always() && steps.evidence.outcome == 'success'");
    expect(uploads[0].with).toMatchObject({ path: '.forge-agent/swebench-artifact', 'retention-days': 14 });
    if (mode === 'regrade') expect(JSON.stringify(workflow)).not.toContain('secrets.FORGE_BENCHMARK');
    else {
      expect(exporter.env.BENCHMARK_API_KEY).toContain('secrets.FORGE_BENCHMARK_API_KEY');
      expect(exporter.env.BENCHMARK_BASE_URL).toContain('secrets.FORGE_BENCHMARK_BASE_URL');
    }
  });
  it('keeps regrading signals without copying messages, model settings or diagnostics', () => {
    const gate = { purpose: 'review_gate', status: 'failed', startedAt, error: 'private' };
    for (const original of [
      null, { running: true }, snapshot('completed'), snapshot('needs_attention', { error: 'private' }),
      snapshot('failed', { verification: { status: 'failed', output: 'private' } }),
      snapshot('completed', { finalization: 'failed' }),
      { ...snapshot('completed'), error: 'private' },
      { ...snapshot('failed'), messages: [{ role: 'assistant', stopReason: 'error', content: 'private' }] },
      { ...snapshot('failed'), subagents: [{ ...gate, errorCode: 'invalid_review' }] },
      { ...snapshot('failed'), subagents: [{ ...gate, budget: { exceededReason: 'private' } }] },
      { ...snapshot('failed'), subagents: [{ ...gate, startedAt: '2026-01-01', errorCode: 'invalid_review' }] },
    ]) {
      const projected = JSON.parse(JSON.stringify(gradingSnapshot(original)));
      expect(JSON.stringify(projected)).not.toContain('private');
      const classify = data => {
        const { taskError, ...result } = retainedExecutionFailure(data);
        return { ...result, hasError: Boolean(taskError) };
      };
      expect(classify(projected)).toEqual(classify(original));
    }
  });
  it.each(['real', 'regrade'])('stages only grading files in %s mode without modifying source evidence', async mode => {
    const path = await root();
    const validation = mode === 'real' ? 'swebench-real-validation' : 'regrade-source/swebench-real-validation';
    const run = mode === 'real' ? 'swebench-real-run' : 'swebench-regraded';
    const dir = join(run, 'executions', 'owner__repo-1.bare-pi.r1');
    await mkdir(join(path, validation), { recursive: true });
    await mkdir(join(path, dir, 'controller'), { recursive: true });
    await mkdir(join(path, run, 'harness'));
    const original = JSON.stringify({
      ...snapshot('completed'), entries: ['private'], model: { providerBaseUrl: 'https://private.invalid' },
      messages: [{ role: 'user', content: 'private prompt' }], sessionFile: 'private file',
    });
    const write = (file, text) => writeFile(join(path, file), text);
    await write(join(validation, 'cohort-validation.json'), '{ "valid": 1 }');
    await write(join(run, 'report.json'), JSON.stringify({
      taskError: 'private', sessionFile: 'private', messages: ['private'], providerBaseUrl: 'private',
      results: [{ reason: 'completion_gate', accepted: false, diagnostic: 'private', reusedFrom: 'private' }],
    }));
    await write(join(run, 'harness', 'scripts__swebench-agent.mjs'), 'original harness');
    await write(join(run, 'harness', 'models.json'), 'private configuration');
    await write(join(dir, 'controller', 'request.json'), 'private request');
    await write(join(dir, 'agent.log'), 'private log');
    await write(join(dir, 'prediction.patch'), 'patch bytes\n');
    await write(join(dir, 'snapshot.json'), original);
    const staged = await stageEvidence(path, mode, ['private']);
    const read = (...parts) => readFile(join(staged, ...parts), 'utf8');
    expect(await read(dir, 'prediction.patch')).toBe('patch bytes\n');
    expect(await read(run, 'harness', 'scripts__swebench-agent.mjs')).toBe('original harness');
    await expect(read(run, 'harness', 'models.json')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await read(validation, 'cohort-validation.json')).toBe('{ "valid": 1 }');
    expect(JSON.parse(await read(dir, 'snapshot.json'))).toEqual(JSON.parse(JSON.stringify(gradingSnapshot(JSON.parse(original)))));
    expect(JSON.parse(await read('projection.json')).projected).toContainEqual({
      path: [...dir.split(/[\\/]/), 'snapshot.json'].join('/'), originalSha256: sha256(original),
      publishedSha256: sha256(await read(dir, 'snapshot.json')),
    });
    expect(JSON.parse(await read(run, 'report.json'))).toMatchObject({ results: [{ reason: 'completion_gate', accepted: false }] });
    await expect(read(dir, 'agent.log')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(read(dir, 'controller', 'request.json')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(path, dir, 'snapshot.json'), 'utf8')).toBe(original);
    await expect(stageEvidence(path, mode)).rejects.toMatchObject({ code: 'EEXIST' });
  });
  it('blocks the upload if an immutable patch contains a protected value', async () => {
    const path = await root();
    const dir = join(path, 'swebench-real-run', 'executions', 'owner__repo-1.direct.r1');
    await mkdir(dir, { recursive: true });
    await mkdir(join(path, 'swebench-real-validation'));
    await writeFile(join(path, 'swebench-real-validation', 'cohort-validation.json'), '{}');
    await writeFile(join(dir, 'prediction.patch'), 'private fixture');
    await expect(stageEvidence(path, 'real', ['private fixture'])).rejects.toThrow('Refusing to publish');
  });
  it('scores host gate, budget and verification failures as workflow outcomes', () => {
    for (const [status, kind] of [['needs_attention', 'completion_gate'], ['budget_exceeded', 'task_budget'], ['aborted', 'interrupted'], ['interrupted', 'interrupted']]) {
      expect(retainedExecutionFailure(snapshot(status, { error: 'Task did not finish' }), { legacyError: 'Task did not finish' })).toMatchObject({ infrastructureFailure: false, workflowFailure: true, failureKind: kind });
    }
    expect(retainedExecutionFailure(snapshot('failed', { verification: { status: 'failed' }, error: 'Check failed' }))).toMatchObject({ infrastructureFailure: false, failureKind: 'configured_check' });
  });
  it('keeps reviewer-local budget and malformed output in the workflow denominator without error-string guessing', () => {
    for (const evidence of [{ budget: { exceededReason: 'Any localized budget reason' } }, { errorCode: 'invalid_review' }]) {
      const data = { ...snapshot('failed', { error: 'Reviewer did not complete' }), subagents: [{ purpose: 'review_gate', status: 'failed', startedAt, ...evidence }] };
      expect(retainedExecutionFailure(data, { legacyError: data.task.error })).toMatchObject({ infrastructureFailure: false, workflowFailure: true });
      data.subagents[0].startedAt = '2026-11-11T08:00:00.000Z';
      expect(retainedExecutionFailure(data).infrastructureFailure).toBe(true);
    }
  });
  it('does not turn an earlier failed reviewer into a failure after the workflow actually recovered', () => {
    const data = { ...snapshot('completed'), subagents: [{ purpose: 'review_gate', status: 'failed', startedAt, budget: { exceededReason: 'local limit' } }, { purpose: 'review_gate', status: 'completed', startedAt }] };
    expect(retainedExecutionFailure(data)).toEqual({ infrastructureFailure: false, workflowFailure: false, taskError: null });
  });
  it('retains transport, provider, patch and persistence faults as infrastructure even with a terminal host state', () => {
    for (const signals of [{ transportError: 'HTTP polling failed' }, { patchError: 'Patch collection failed' }]) expect(retainedExecutionFailure(snapshot('completed'), signals).infrastructureFailure).toBe(true);
    expect(retainedExecutionFailure({ ...snapshot('failed'), messages: [{ role: 'assistant', stopReason: 'error' }] }).infrastructureFailure).toBe(true);
    expect(retainedExecutionFailure(snapshot('needs_attention', { finalization: 'failed' })).infrastructureFailure).toBe(true);
    expect(retainedExecutionFailure({ running: false }).infrastructureFailure).toBe(true);
    expect(retainedExecutionFailure(snapshot('failed', { error: 'unknown runtime fault' })).infrastructureFailure).toBe(true);
  });
  it('does not invent a successful delivery when official grading passes a stopped workflow', () => {
    const host = retainedExecutionFailure(snapshot('needs_attention', { error: 'Unconfirmed criterion' }));
    const grade = gradeObservation({ official: { valid: true, resolved: true }, completed: false, integrity: true, emptyPatch: false });
    expect(host).toMatchObject({ infrastructureFailure: false, workflowFailure: true });
    expect(grade).toMatchObject({ officialResolved: true, accepted: true, falseCompletion: null, infrastructureFailure: false });
  });
});


describe('fixed native-boundary capture admission',()=>{
  const spec={id:'owner__repo-1',patchSha256:'a'.repeat(64),effectiveHead:'b'.repeat(40)};
  const make=()=>({case:spec,result:{candidateUnchanged:true,finalPatchSha256:spec.patchSha256,protection:'unchanged',designCompletedAt:'2026-11-16T00:00:00.000Z',injectedAt:'2026-11-16T00:00:01.000Z',children:[],reviewEvidence:{task:{prompt:'Original request',behavior:{requestSha256:sha256('Original request'),plan:{status:'ready'},receipts:[{source:'pi-builtin-shell'}]}}}}});
  it('preserves real receipt identity without rewriting its source',async()=>{
    const {admitNativeReviewCapture}=await import('../scripts/behavior-replay-protocol.mjs');const report=make(),saved=structuredClone(report);
    const value=admitNativeReviewCapture(spec,report,'Original request',behavior=>{expect(behavior.receipts[0].source).toBe('pi-builtin-shell');return behavior;});
    expect(value.behavior).toEqual(report.result.reviewEvidence.task.behavior);expect(report).toEqual(saved);
  });
  it('retains unavailable preparation instead of making up a native baseline',async()=>{
    const {admitNativeReviewCapture}=await import('../scripts/behavior-replay-protocol.mjs');const report=make();delete report.result.reviewEvidence;report.executionFailure='budget exhausted';
    expect(admitNativeReviewCapture(spec,report,'Original request',()=>{throw Error('must not parse');})).toMatchObject({behavior:undefined,unavailable:expect.any(String)});
  });
  it.each(['patch','request','protection','reviewer','order','receipt_source'])('rejects a %s mismatch',async kind=>{
    const {admitNativeReviewCapture}=await import('../scripts/behavior-replay-protocol.mjs');const report=make();
    if(kind==='patch')report.case={...spec,patchSha256:'f'.repeat(64)};
    if(kind==='request')report.result.reviewEvidence.task.prompt='Different request';
    if(kind==='protection')report.result.protection='changed';
    if(kind==='reviewer')report.result.children=[{purpose:'review_gate'}];
    if(kind==='order')report.result.designCompletedAt='2026-11-16T00:00:02.000Z';
    if(kind==='receipt_source')report.result.reviewEvidence.task.behavior.receipts[0].source='pi-programmatic-shell';
    expect(()=>admitNativeReviewCapture(spec,report,'Original request',behavior=>{if(behavior.receipts[0].source!=='pi-builtin-shell')throw Error('invalid source');return behavior;})).toThrow();
  });
});

it('retains a captured unavailable plan without a fabricated design timestamp',async()=>{
 const {admitNativeReviewCapture}=await import('../scripts/behavior-replay-protocol.mjs');
 const spec={id:'owner__repo-1',patchSha256:'a'.repeat(64),effectiveHead:'b'.repeat(40)};
 const behavior={requestSha256:sha256('Original request'),plan:{status:'unavailable',checks:[]}};
 const report={case:spec,result:{candidateUnchanged:true,finalPatchSha256:spec.patchSha256,protection:'unchanged',children:[],reviewEvidence:{task:{prompt:'Original request',behavior}}}};
 expect(admitNativeReviewCapture(spec,report,'Original request',x=>x)).toMatchObject({behavior,unavailable:expect.any(String)});
});
