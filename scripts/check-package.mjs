#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, mkdir, symlink, rm, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { packageDocs, sourceTree } from './package-docs.mjs';

const execute = promisify(execFile), root = process.cwd();
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run this check through npm run pack:check');
const temporary = await mkdtemp(join(tmpdir(), 'forge-package-'));

async function pack(cwd, folder) {
  const destination = join(temporary, folder);
  await mkdir(destination);
  const packed = await execute(process.execPath, [npmCli, 'pack', '--json', '--ignore-scripts', '--pack-destination', destination], { cwd, windowsHide: true, maxBuffer: 4_000_000 });
  const [metadata] = JSON.parse(packed.stdout);
  const tarball = join(destination, metadata.filename);
  await execute('tar', ['-xzf', tarball, '-C', destination], { windowsHide: true });
  return { metadata, paths: metadata.files.map((file) => file.path), tarball, packageRoot: join(destination, 'package') };
}

try {
  // Let npm select the files first. Edit only its extracted documentation,
  // then verify and install the very same archive that release CI uploads.
  const stage = await pack(root, 'stage');
  const tree = sourceTree(root);
  const prepared = await packageDocs(stage.packageRoot, stage.paths, tree);
  const { metadata, paths, tarball, packageRoot } = await pack(stage.packageRoot, 'final');
  const original = new Set(stage.paths);
  if (paths.length !== original.size || paths.some((path) => !original.has(path)))
    throw new Error('Package file list changed while preparing documentation');
  const checked = await packageDocs(packageRoot, paths);
  console.log('PASS ' + checked.docs + ' documents, ' + checked.local + ' local references, '
    + prepared.externalized + ' source references at ' + (tree.commit ?? 'local paths (no Git metadata)'));
  const required = ['dist/pi-cli.js', 'dist/web/network.js', 'dist/web/conversations.js', 'dist/task/shell-timeout.js', 'dist/web/server.js', 'dist/web/ui/index.html', 'dist/web/ui/lifecycle.js', 'dist/task/checkpoints.js', 'dist/task/behavior.js', 'dist/task/behavior-runtime.js', 'dist/task/queue.js', 'dist/task/plan.js', 'dist/task/context.js', 'dist/task/lifecycle.js', 'dist/task/result.js', 'dist/task/timeline.js', 'dist/task/git.js', 'dist/task/review.js', 'dist/task/review-telemetry.js', 'dist/task/review-boundary-evidence.js', 'dist/task/output-guard.js', 'dist/verification/evidence.js', 'dist/verification/protected.js', 'README.md', 'README.en.md', 'CHANGELOG.md', 'SECURITY.md', 'AGENTS.md', 'CONTRIBUTING.md', 'docs/README.md', 'docs/operations.md', 'docs/architecture-deep-dive.md', 'docs/execution-records.md', 'docs/evaluation.md', 'docs/task-results.md', 'docs/behavior-checks.md', 'LICENSE', 'forge-agent.schema.json'];
  required.push(
    'CODE_OF_CONDUCT.md',
    'dist/task/direct-evidence.js',
    'dist/task/direct-test-command.js',
    'dist/task/node-test-report.js',
    'dist/verification/test-discovery.js',
    'dist/verification/test-imports.js',
    'docs/assets/workspace.png',
    'docs/assets/delivery-example.png',
    'docs/assets/delivery-blocked.png',
    'docs/assets/delivery-mobile.png',
    'docs/evaluations/direct-delivery-2026-12-27.md',
    'docs/evaluations/direct-delivery-2026-12-27-baseline.json',
    'docs/evaluations/direct-delivery-2026-12-27-candidate.json',
    'docs/assets/delivery-partial-mobile.png',
    'docs/assets/delivery-skipped.png',
    'docs/evaluations/direct-targets-2026-12-28.md',
    'docs/evaluations/direct-targets-2026-12-28-baseline.json',
    'docs/evaluations/direct-targets-2026-12-28-candidate.json',
    'docs/evaluations/direct-discovery-2026-12-28-baseline.json',
    'docs/evaluations/direct-discovery-2026-12-28-candidate.json',
  );
  for (const path of required) if (!paths.includes(path)) throw new Error('Missing package asset: ' + path);
  if (paths.some((path) => /(^|\/)(?:auth\.json|models\.json|\.env|node_modules|\.git|\.forge-agent|tests|archive)(\/|$)/.test(path))) throw new Error('Unexpected private/development file in npm package');
  let installed = packageRoot;
  if (process.argv.includes('--install')) {
    // Release CI verifies a clean dependency install from the actual tarball.
    const installRoot = join(temporary, 'installed'); await mkdir(installRoot);
    await execute(process.execPath, [npmCli, 'install', '--prefix', installRoot, '--no-audit', '--no-fund', '--package-lock=true', tarball], { windowsHide: true, timeout: 300000, maxBuffer: 2_000_000 });
    installed = join(installRoot, 'node_modules', 'forge-agent');
    await execute(process.execPath, [npmCli, 'audit', '--prefix', installRoot, '--omit=dev', '--audit-level=low'], { windowsHide: true, timeout: 300000, maxBuffer: 2_000_000 });
    console.log('PASS published production dependency audit from the consumer install lockfile');
    const output = await execute(process.execPath, [join(installed, 'dist', 'pi-cli.js'), '--version'], { windowsHide: true });
    if (!output.stdout.includes('forge-agent ' + metadata.version)) throw new Error('Installed CLI did not start');
  } else {
    // Fast local check: tarball assets + executable, reusing already installed dependencies.
    await symlink(join(root, 'node_modules'), join(packageRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    const output = await execute(process.execPath, [join(packageRoot, 'dist', 'pi-cli.js'), '--version'], { windowsHide: true });
    if (!output.stdout.includes('forge-agent ' + metadata.version)) throw new Error('Packed CLI did not start');
  }
  // Starting the CLI does not load the lazy ESM lexer. Exercise discovery
  // from the packaged module so a missing runtime dependency fails here.
  const probe = join(temporary, 'probe');
  await mkdir(probe);
  await writeFile(join(probe, 'price.js'), 'export const price = 100;');
  await writeFile(join(probe, 'checkout.test.mjs'), "import { price } from './price.js';");
  const discovery = pathToFileURL(join(installed, 'dist', 'verification', 'test-discovery.js'));
  const { discoverTestGroups } = await import(discovery.href);
  const { groups } = await discoverTestGroups(probe, ['price.js']);
  if (groups[0]?.relation !== 'imported' || groups[0].tests[0] !== 'checkout.test.mjs')
    throw new Error('Packaged test import discovery failed');
  const outputDirectory = resolve('.forge-agent/packages'); await mkdir(outputDirectory, { recursive: true });
  await copyFile(tarball, join(outputDirectory, metadata.filename));
  const sha256 = createHash('sha256').update(await readFile(tarball)).digest('hex');
  await writeFile(join(outputDirectory, metadata.filename + '.sha256'), sha256 + '  ' + metadata.filename + '\n');
  console.log('PASS package assets, CLI, test import discovery and ' + (process.argv.includes('--install') ? 'clean installation with a clean production audit' : 'installed local dependencies'));
  console.log(join(outputDirectory, metadata.filename));
} finally { await rm(temporary, { recursive: true, force: true }); }
