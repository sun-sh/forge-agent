import { lstat, readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';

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

function extractTargetSignals(changedPaths: ReadonlyArray<string>): {
  stems: Set<string>;
  parentDirs: Set<string>;
  tokens: Set<string>;
  extensions: Set<string>;
} {
  const stems = new Set<string>();
  const parentDirs = new Set<string>();
  const tokens = new Set<string>();
  const extensions = new Set<string>();
  for (const raw of changedPaths) {
    const normalized = raw.replaceAll('\\', '/').replace(/^\.\//, '');
    if (!isCodeFilePath(normalized)) continue;
    const ext = extname(normalized).toLowerCase();
    if (ext) extensions.add(ext);
    const parts = normalized.split('/').filter(Boolean);
    const file = parts.at(-1) ?? '';
    const stem = basename(file, ext).toLowerCase().replace(/^_+/, '');
    if (stem.length >= 2 && !GENERIC_SEGMENTS.has(stem)) stems.add(stem);
    for (const token of tokenize(file)) tokens.add(token);
    // Include immediate parent directory tokens (e.g. sphinx/domains/std.py -> domain, domains; django/db/migrations/serializer.py -> migrations)
    const parent = parts.length >= 2 ? parts[parts.length - 2]!.toLowerCase().replace(/^_+/, '') : '';
    if (parent.length >= 3 && !GENERIC_SEGMENTS.has(parent)) parentDirs.add(parent);
    for (const token of tokenize(parent)) tokens.add(token);
  }
  return { stems, parentDirs, tokens, extensions };
}

function compatibleExtension(testExt: string, changedExts: ReadonlySet<string>): boolean {
  if (!changedExts.size) return true;
  if (testExt === '.py') return changedExts.has('.py');
  if (testExt === '.go') return changedExts.has('.go');
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(testExt)) {
    return ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].some((ext) => changedExts.has(ext));
  }
  return changedExts.has(testExt);
}

/**
 * Deterministically discover repository test files related to edited code paths.
 * Read-only, bounded, never follows symlinks, and language-agnostic.
 */
export async function discoverAffectedTests(
  projectRoot: string,
  changedPaths: ReadonlyArray<string>,
  maxResults = 6,
): Promise<string[]> {
  const { stems, parentDirs, tokens, extensions } = extractTargetSignals(changedPaths);
  if (!stems.size && !tokens.size && !parentDirs.size) return [];

  const testFiles: string[] = [];
  let visited = 0;

  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (depth > MAX_WALK_DEPTH || visited >= MAX_WALK_FILES) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_WALK_FILES) return;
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
      if (!isTestFilePath(rel)) continue;
      if (!compatibleExtension(extname(name).toLowerCase(), extensions)) continue;
      testFiles.push(rel);
    }
  };

  await walk(projectRoot, '', 0);
  if (!testFiles.length) return [];

  const scored: Array<{ path: string; score: number }> = [];
  for (const rel of testFiles) {
    const parts = rel.split('/');
    const file = parts.at(-1) ?? rel;
    const testParent = (parts.length >= 2 ? parts[parts.length - 2]! : '')
      .toLowerCase()
      .replace(/^_+/, '');
    const baseStem = basename(file, extname(file))
      .toLowerCase()
      .replace(/^(?:unit)?test_/, '')
      .replace(/_test$/, '')
      .replace(/\.(?:test|spec)$/, '');
    const fileTokens = new Set(tokenize(file));
    const pathTokens = new Set(parts.flatMap((segment) => tokenize(segment)));

    let score = 0;
    const sameSubsystemDir = Boolean(testParent && parentDirs.has(testParent));
    if (sameSubsystemDir) score += 7;
    for (const stem of stems) {
      if (baseStem === stem) score += 10;
      else if (fileTokens.has(stem)) score += 6;
      else if (baseStem.includes(stem) && stem.length >= 3) score += 4;
    }
    for (const token of tokens) {
      if (fileTokens.has(token)) score += 2;
      else if (pathTokens.has(token)) score += 1;
    }
    if (score >= 6) scored.push({ path: rel, score });
  }

  scored.sort(
    (a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path),
  );
  return scored.slice(0, maxResults).map((item) => item.path);
}
