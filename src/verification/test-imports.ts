import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { ImportSpecifier } from 'es-module-lexer';

const MAX_FILES = 256;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FILE_BYTES = 256 * 1024;

// The lexer also reports re-exports, import.meta and type-only declarations.
// A relative static value import is the only dependency we attribute here.
function valueImport(text: string, item: ImportSpecifier) {
  if (item.d !== -1 || !item.n || !/^\.\.?\//.test(item.n)) return;
  const prefix = text.slice(item.ss, item.s - 1).trim();
  if (!/^import\b/.test(prefix) || /^import\s+type\b/.test(prefix) || prefix.includes('/')) return;
  const named = prefix.match(/^import\s*\{([^}]*)\}\s*from$/s);
  if (named && named[1]!.split(',').every((part) => !part.trim() || /^type\s/.test(part.trim())))
    return;
  return item.n;
}

function resolveImport(test: string, specifier: string, files: ReadonlySet<string>) {
  const path = posix.join(posix.dirname(test), specifier);
  if (files.has(path)) return path;
  // A .js import in a TypeScript project often refers to a .ts source.
  // Do not map it over an existing JS file or guess among competing files.
  const choices = path.endsWith('.js')
    ? [path.slice(0, -3) + '.ts', path.slice(0, -3) + '.tsx']
    : !posix.extname(path)
      ? ['.js', '.ts', '.jsx', '.tsx', '/index.ts', '/index.js'].map((suffix) => path + suffix)
      : [];
  const matches = choices.filter((file) => files.has(file));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Index only local test files collected during the bounded directory walk.
 * No project loaders, package imports or test code are executed. */
export async function importingTests(
  project: string,
  targets: ReadonlySet<string>,
  tests: readonly string[],
  files: ReadonlySet<string>,
) {
  const importers = new Map<string, Set<string>>();
  const candidates = tests
    .filter((path) => /\.(?:m?[jt]sx?)$/i.test(path) && !/(?:^|\/)\./.test(path))
    .sort();
  if (!targets.size || !candidates.length) return { importers, incomplete: false };
  const root = await realpath(project).catch(() => undefined);
  if (!root) return { importers, incomplete: true };
  const { init, parse } = await import('es-module-lexer');
  await init;
  let remaining = MAX_BYTES;
  let incomplete = candidates.length > MAX_FILES;
  for (const test of candidates.slice(0, MAX_FILES)) {
    if (!remaining) {
      incomplete = true;
      break;
    }
    const path = join(root, test);
    try {
      if ((await realpath(path)) !== path) {
        incomplete = true;
        continue;
      }
      const handle = await open(
        path,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
      );
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > Math.min(remaining, MAX_FILE_BYTES)) {
          incomplete = true;
          continue;
        }
        remaining -= info.size;
        const bytes = Buffer.alloc(info.size);
        if (
          (await handle.read(bytes, 0, info.size, 0)).bytesRead !== info.size ||
          (await handle.stat()).size !== info.size
        ) {
          incomplete = true;
          continue;
        }
        const text = bytes.toString('utf8');
        for (const item of parse(text)[0]) {
          const specifier = valueImport(text, item);
          if (!specifier) continue;
          const source = resolveImport(test, specifier, files);
          if (!source || !targets.has(source)) continue;
          const matches = importers.get(source) ?? new Set<string>();
          matches.add(test);
          importers.set(source, matches);
        }
      } finally {
        await handle.close();
      }
    } catch {
      incomplete = true;
    }
  }
  return { importers, incomplete };
}
