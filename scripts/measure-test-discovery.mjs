#!/usr/bin/env node
// Run from the checkout whose dist/ is being measured. The input remains
// fixed, including when this script is invoked from the baseline checkout.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const revision = '8b01cea526eb0af35df895d74f20e9743c9778dd';
const { discoverAffectedTests } = await import(
  pathToFileURL(resolve('dist/verification/test-discovery.js')).href
);

async function paths(root, pattern) {
  return (await readdir(root, { recursive: true }))
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => pattern.test(path))
    .sort();
}

async function fingerprint(root, files) {
  const digest = createHash('sha256');
  for (const path of files) digest.update(path).update(await readFile(join(root, path)));
  return digest.digest('hex');
}

// Reference labels come from the TypeScript AST, independently of the
// production lexer. Include literal dynamic imports and exclude type-only ones.
function indexImports(test, text, sources, index) {
  const document = ts.createSourceFile(test, text, ts.ScriptTarget.Latest, true);
  function record(specifier) {
    if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) return;
    const path = posix.join(posix.dirname(test), specifier.text);
    const source = [
      path,
      path.replace(/\.js$/, '.ts'),
      path + '.ts',
      path + '.js',
      path + '/index.ts',
    ].find((file) => sources.has(file));
    if (!source) return;
    if (!index.has(source)) index.set(source, new Set());
    index.get(source).add(test);
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      const named = node.importClause?.namedBindings;
      const typesOnly =
        !node.importClause?.name &&
        named &&
        ts.isNamedImports(named) &&
        named.elements.length &&
        named.elements.every((item) => item.isTypeOnly);
      if (!typesOnly) record(node.moduleSpecifier);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      record(node.arguments[0]);
    ts.forEachChild(node, visit);
  }
  visit(document);
}

const root = await mkdtemp(join(tmpdir(), 'forge-discovery-'));
try {
  const archive = execFileSync('git', ['archive', '--format=tar', revision, 'src', 'tests'], {
    cwd: new URL('../', import.meta.url),
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  execFileSync('tar', ['-xf', '-', '-C', root], { input: archive, windowsHide: true });
  const sources = new Set(await paths(root, /^src\/.*\.[jt]sx?$/));
  const tests = await paths(root, /^tests\/.+\.test\.[jt]s$/);
  const sample = await fingerprint(root, [...sources, ...tests]);
  if (sample !== '47dd8dd3614517bea806035de85f33a82b1938db2a6761b807bce9349008da0c')
    throw new Error('The reference tree differs from the pinned sample.');
  const index = new Map();
  for (const test of tests)
    indexImports(test, await readFile(join(root, test), 'utf8'), sources, index);
  const rows = [];
  for (const file of [...index.keys()].sort()) {
    const importers = index.get(file);
    const candidates = await discoverAffectedTests(root, [file], 6);
    const hits = candidates.filter((test) => importers.has(test));
    rows.push({ file, importers: [...importers], candidates, hits });
  }
  const summary = {
    sources: sources.size,
    tests: tests.length,
    withImporters: rows.length,
    withCandidates: rows.filter((row) => row.candidates.length).length,
    withImportingCandidate: rows.filter((row) => row.hits.length).length,
    firstCandidateImports: rows.filter((row) => row.importers.includes(row.candidates[0])).length,
  };
  const report = {
    protocol: 'direct-discovery-v1',
    revision,
    sample,
    build: await fingerprint('dist', await paths('dist', /\.(js|css|html)$/)),
    harness: createHash('sha256')
      .update(await readFile(new URL(import.meta.url)))
      .digest('hex'),
    node: process.version,
    typescript: ts.version,
    platform: process.platform,
    summary,
    rows,
  };
  await mkdir('.forge-agent/direct-targets', { recursive: true });
  await writeFile(
    '.forge-agent/direct-targets/discovery.json',
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(summary, 'sample', sample, 'build', report.build, 'harness', report.harness);
} finally {
  await rm(root, { recursive: true, force: true });
}
