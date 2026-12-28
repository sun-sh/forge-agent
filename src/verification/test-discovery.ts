import { lstat, readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { importingTests } from './test-imports.js';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.tox',
  '.forge-agent',
  'dist',
  'build',
  'coverage',
  'target',
  'vendor',
]);

const GENERIC_SEGMENTS = new Set([
  'src',
  'lib',
  'pkg',
  'app',
  'core',
  'internal',
  'common',
  'utils',
  'util',
  'index',
  'init',
  '__init__',
  'main',
]);

const CODE_EXTENSIONS = new Set([
  '.py',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.go',
  '.rs',
  '.java',
  '.rb',
]);

const MAX_WALK_FILES = 25_000;
const MAX_WALK_DEPTH = 6;

export function isTestFilePath(relPath: string): boolean {
  const normalized = relPath.replaceAll('\\', '/');
  return (
    /(?:^|\/)(?:(?:unit)?test_[^/]+\.py|[^/]+_test\.py)$/i.test(normalized) ||
    /(?:^|\/)[^/]+\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/i.test(normalized) ||
    /(?:^|\/)[^/]+_test\.go$/i.test(normalized) ||
    /(?:^|\/)(?:tests?|testing|__tests__)\/[^/]+\.(?:py|[cm]?[jt]sx?|go)$/i.test(normalized)
  );
}

export function isCodeFilePath(relPath: string): boolean {
  const normalized = relPath.replaceAll('\\', '/');
  if (isTestFilePath(normalized)) return false;
  return CODE_EXTENSIONS.has(extname(normalized).toLowerCase());
}

function tokenize(segment: string): string[] {
  const cleaned = segment
    .replace(/\.[^.]+$/, '')
    .replace(/^(?:unit)?test_/, '')
    .replace(/_test$/, '')
    .replace(/\.(?:test|spec)$/, '')
    .replace(/^_+/, '');
  const parts = cleaned
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !GENERIC_SEGMENTS.has(token));
  const expanded = new Set<string>();
  for (const token of parts) {
    expanded.add(token);
    if (token.endsWith('s') && token.length >= 4) expanded.add(token.slice(0, -1));
  }
  return [...expanded];
}

/** Separate explicit file relationships from broader search suggestions. */
export interface AffectedTestGroup {
  source: string;
  tests: string[];
  relation: 'paired' | 'imported' | 'suggested';
}

const TEST_ROOT = /^(?:tests?|testing|__tests__)$/i;
function describePath(path: string, test: boolean) {
  const parts = path.split('/');
  const file = parts.pop()!;
  const extension = extname(file);
  const stem = basename(file, extension);
  // Keep package names and business directories. Only strip conventional
  // source/test tree markers, so cart/src/price cannot match other/src/price.
  const tree = parts
    .filter(
      (part, index) =>
        (index === 1 && /^(?:packages|apps|services)$/.test(parts[0]!)) ||
        (part !== 'src' && !TEST_ROOT.test(part)),
    )
    .join('/');
  const parent = (parts.at(-1) ?? '').toLowerCase().replace(/^_+/, '');
  return {
    path,
    tree,
    parent,
    language: /^\.[cm]?[jt]sx?$/i.test(extension) ? 'js' : extension.toLowerCase(),
    stem: test
      ? stem
          .replace(/^(?:unit)?test_/, '')
          .replace(/_test$/, '')
          .replace(/\.(?:test|spec)$/, '')
      : stem,
    fileTokens: new Set(tokenize(file)),
    pathTokens: new Set(parts.flatMap(tokenize)),
  };
}

export function groupTestCandidates(
  changedPaths: readonly string[],
  testFiles: readonly string[],
  maxResults = 6,
): AffectedTestGroup[] {
  const tests = testFiles.map((file) => describePath(file, true));
  const groups: AffectedTestGroup[] = [];
  for (const source of new Set(changedPaths)) {
    if (!isCodeFilePath(source)) continue;
    const code = describePath(source, false);
    const stem = code.stem.toLowerCase().replace(/^_+/, '');
    const specific = stem.length >= 2 && !GENERIC_SEGMENTS.has(stem);
    const subsystem = code.parent.length >= 3 && !GENERIC_SEGMENTS.has(code.parent);
    const tokens = new Set([...code.fileTokens, ...tokenize(code.parent)]);
    const scored: Array<{ path: string; score: number; paired: boolean }> = [];
    for (const test of tests) {
      if (code.language !== test.language) continue;
      const paired = test.tree === code.tree && test.stem === code.stem;
      const base = test.stem.toLowerCase();
      let score = paired ? 20 : 0;
      if (subsystem && code.parent === test.parent) score += 7;
      if (specific) {
        if (base === stem) score += 10;
        else if (test.fileTokens.has(stem)) score += 6;
        else if (stem.length >= 3 && base.includes(stem)) score += 4;
      }
      for (const token of tokens) {
        if (test.fileTokens.has(token)) score += 2;
        else if (test.pathTokens.has(token)) score += 1;
      }
      if (score >= 6) scored.push({ path: test.path, score, paired });
    }
    if (!scored.length) continue;
    const paired = scored.some((item) => item.paired);
    const matches = scored
      .filter((item) => item.paired === paired)
      .sort(
        (a, b) =>
          b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path),
      )
      .slice(0, maxResults);
    if (matches.length)
      groups.push({
        source,
        relation: paired ? 'paired' : 'suggested',
        tests: matches.map((item) => item.path),
      });
  }
  return groups.sort((a, b) => Number(b.relation === 'paired') - Number(a.relation === 'paired'));
}

/** Offer a target per change before alternatives for the same change. */
export function rankedTestFiles(groups: readonly AffectedTestGroup[], maxResults = 6): string[] {
  return [
    ...new Set([
      ...groups.map((group) => group.tests[0]!),
      ...groups.flatMap((group) => group.tests),
    ]),
  ].slice(0, maxResults);
}

/** Read-only, bounded, never follows symlinks. Scan once for all edited files. */
export async function discoverTestGroups(
  projectRoot: string,
  changedPaths: readonly string[],
  maxResults = 6,
) {
  const sources = changedPaths
    .map((path) => path.replaceAll('\\', '/').replace(/^\.\//, ''))
    .filter(isCodeFilePath);
  if (!sources.length || maxResults <= 0) return { groups: [], incomplete: false };
  let incomplete = false;
  const testFiles: string[] = [];
  const modules = new Set<string>();
  let visited = 0;

  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (depth > MAX_WALK_DEPTH || visited >= MAX_WALK_FILES) {
      incomplete = true;
      return;
    }
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      incomplete = true;
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_WALK_FILES) {
        incomplete = true;
        return;
      }
      if (entry.isSymbolicLink()) continue;
      const name = entry.name;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(name) || (name.startsWith('.') && name !== '.github')) continue;
        await walk(join(dir, name), prefix ? `${prefix}/${name}` : name, depth + 1);
        continue;
      }
      if (!entry.isFile()) {
        try {
          const info = await lstat(join(dir, name));
          if (info.isSymbolicLink() || !info.isFile()) continue;
        } catch {
          continue;
        }
      }
      visited++;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (/\.[cm]?[jt]sx?$/i.test(name)) modules.add(rel);
      if (isTestFilePath(rel)) testFiles.push(rel);
    }
  };

  await walk(projectRoot, '', 0);
  // Keep one extra result until import resolution tells us which path-only
  // groups survive. A limited list must never look like an exhaustive scan.
  const groups = groupTestCandidates(sources, testFiles, maxResults + 1);
  const remaining = new Set(sources.filter((file) => modules.has(file)));
  for (const group of groups) if (group.relation === 'paired') remaining.delete(group.source);
  const index = await importingTests(projectRoot, remaining, testFiles, modules);
  for (const [source, matches] of index.importers) {
    const group = groups.find((item) => item.source === source);
    // Prefer the suggestions with matching names among actual importers.
    const tests = [
      ...new Set([...(group?.tests ?? []).filter((file) => matches.has(file)), ...matches]),
    ];
    if (group) {
      group.relation = 'imported';
      group.tests = tests;
    } else groups.push({ source, tests, relation: 'imported' });
  }
  for (const group of groups) {
    if (group.relation === 'imported' || group.tests.length <= maxResults) continue;
    group.tests = group.tests.slice(0, maxResults);
    incomplete = true;
  }
  groups.sort((a, b) => Number(a.relation === 'suggested') - Number(b.relation === 'suggested'));
  return { groups, incomplete: incomplete || index.incomplete };
}

export async function discoverAffectedTests(
  projectRoot: string,
  changedPaths: readonly string[],
  maxResults = 6,
): Promise<string[]> {
  const { groups } = await discoverTestGroups(projectRoot, changedPaths, maxResults);
  return rankedTestFiles(groups, maxResults);
}
