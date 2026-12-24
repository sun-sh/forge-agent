import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';

export type DetectedTestRunner =
  | 'django-test'
  | 'pytest'
  | 'unittest'
  | 'vitest'
  | 'jest'
  | 'node-test'
  | 'go-test';

export interface AffectedTestPlan {
  runner: DetectedTestRunner;
  files: string[];
  command: string;
}

const SAFE_PATH_RE = /^[A-Za-z0-9_./@-]+$/;

function quoteArg(value: string): string {
  if (SAFE_PATH_RE.test(value)) return value;
  return `"${value.replaceAll('"', '\\"')}"`;
}

/**
 * Condenses verbose test runner output into failure diagnostics + final summary
 * so the model receives high-signal failure context without flooding the window.
 */
export function summarizeTestOutput(output: string, maxChars = 4_000): string {
  const plain = output.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').trim();
  if (plain.length <= maxChars) return plain;

  const lines = plain.split(/\r?\n/);
  const failureBudget = Math.floor(maxChars * 0.7);
  const tailBudget = maxChars - failureBudget - 120;

  const interesting: string[] = [];
  let inFailureBlock = false;
  let failureChars = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const startsFailure =
      /^(?:={2,}\s*(?:FAILURES|ERRORS)|FAIL\s|FAILED\s|---\s*FAIL:|Traceback \(most recent call last\):|AssertionError|TypeError|ReferenceError|SyntaxError|Error:|❯\s)/.test(
        line.trim(),
      );
    if (startsFailure) inFailureBlock = true;
    if (inFailureBlock) {
      if (failureChars + line.length + 1 <= failureBudget) {
        interesting.push(line);
        failureChars += line.length + 1;
      } else {
        break;
      }
      if (/^={3,}\s*short test summary/i.test(line.trim())) inFailureBlock = false;
    }
  }

  const tailLines: string[] = [];
  let tailChars = 0;
  for (let i = lines.length - 1; i >= 0 && tailLines.length < 25; i--) {
    const line = lines[i]!;
    if (tailChars + line.length + 1 > tailBudget) break;
    tailLines.unshift(line);
    tailChars += line.length + 1;
  }

  const header = `[Forge test output summary: condensed from ${plain.length} chars]`;
  if (!interesting.length) {
    return `${header}\n${plain.slice(0, failureBudget)}\n...\n${tailLines.join('\n')}`;
  }
  return `${header}\n${interesting.join('\n')}\n\n--- Tail Summary ---\n${tailLines.join('\n')}`;
}

function readPackageJson(projectRoot: string): Record<string, unknown> | undefined {
  const pkgPath = join(projectRoot, 'package.json');
  if (!existsSync(pkgPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function hasPytestConfig(projectRoot: string): boolean {
  if (
    existsSync(join(projectRoot, 'pytest.ini')) ||
    existsSync(join(projectRoot, 'conftest.py')) ||
    existsSync(join(projectRoot, 'tests', 'conftest.py')) ||
    existsSync(join(projectRoot, 'testing', 'conftest.py'))
  )
    return true;
  for (const file of ['pyproject.toml', 'setup.cfg', 'tox.ini']) {
    const full = join(projectRoot, file);
    if (!existsSync(full)) continue;
    try {
      const content = readFileSync(full, 'utf8');
      if (/\[(?:tool\.)?pytest|pytest/i.test(content)) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

export function detectProjectTestRunner(
  projectRoot: string,
  targetFiles: ReadonlyArray<string> = [],
): DetectedTestRunner | undefined {
  const exts = new Set(targetFiles.map((file) => extname(file).toLowerCase()));

  if (
    (exts.has('.py') || !exts.size) &&
    existsSync(join(projectRoot, 'tests', 'runtests.py'))
  ) {
    return 'django-test';
  }

  if (
    exts.has('.py') ||
    (!exts.size &&
      (existsSync(join(projectRoot, 'pyproject.toml')) ||
        existsSync(join(projectRoot, 'pytest.ini')) ||
        existsSync(join(projectRoot, 'setup.cfg')) ||
        existsSync(join(projectRoot, 'setup.py'))))
  ) {
    return hasPytestConfig(projectRoot) ? 'pytest' : 'unittest';
  }

  if (exts.has('.go') || (!exts.size && existsSync(join(projectRoot, 'go.mod')))) {
    return 'go-test';
  }

  const pkg = readPackageJson(projectRoot);
  if (pkg) {
    const deps = {
      ...((pkg['dependencies'] as Record<string, unknown>) ?? {}),
      ...((pkg['devDependencies'] as Record<string, unknown>) ?? {}),
    };
    const scripts = (pkg['scripts'] as Record<string, unknown>) ?? {};
    const testScript = typeof scripts['test'] === 'string' ? scripts['test'] : '';
    if ('vitest' in deps || /\bvitest\b/.test(testScript)) return 'vitest';
    if ('jest' in deps || /\bjest\b/.test(testScript)) return 'jest';
    if (/\bnode\s+--test\b/.test(testScript)) return 'node-test';
  }

  if ([...exts].some((ext) => ['.js', '.mjs', '.cjs'].includes(ext))) {
    return 'node-test';
  }
  return undefined;
}

/**
 * Builds a zero-config, narrowly scoped test command for discovered affected test files.
 * Never invents shell pipelines or modifies repository files.
 */
export function buildAffectedTestCommand(
  projectRoot: string,
  affectedTests: ReadonlyArray<string>,
  maxFiles = 5,
): AffectedTestPlan | undefined {
  const files = [...new Set(affectedTests.map((file) => file.replaceAll('\\', '/')))]
    .filter(Boolean)
    .slice(0, maxFiles);
  if (!files.length) return undefined;

  const runner = detectProjectTestRunner(projectRoot, files);
  if (!runner) return undefined;

  if (runner === 'django-test') {
    const pyFiles = files.filter((file) => file.endsWith('.py'));
    if (!pyFiles.length) return undefined;
    const labels = [
      ...new Set(
        pyFiles.map((file) =>
          file
            .replace(/^tests\//, '')
            .replace(/\.py$/, '')
            .replaceAll('/', '.'),
        ),
      ),
    ];
    return {
      runner,
      files: pyFiles,
      command: `python tests/runtests.py ${labels.map(quoteArg).join(' ')}`,
    };
  }

  if (runner === 'pytest') {
    const pyFiles = files.filter((file) => file.endsWith('.py'));
    if (!pyFiles.length) return undefined;
    return {
      runner,
      files: pyFiles,
      command: `python -m pytest -q ${pyFiles.map(quoteArg).join(' ')}`,
    };
  }

  if (runner === 'unittest') {
    const pyFiles = files.filter((file) => file.endsWith('.py'));
    if (!pyFiles.length) return undefined;
    return {
      runner,
      files: pyFiles,
      command: `python -m unittest ${pyFiles.map(quoteArg).join(' ')}`,
    };
  }

  if (runner === 'vitest') {
    return {
      runner,
      files,
      command: `npx vitest run ${files.map(quoteArg).join(' ')}`,
    };
  }

  if (runner === 'jest') {
    return {
      runner,
      files,
      command: `npx jest --runInBand ${files.map(quoteArg).join(' ')}`,
    };
  }

  if (runner === 'node-test') {
    return {
      runner,
      files,
      command: `node --test ${files.map(quoteArg).join(' ')}`,
    };
  }

  if (runner === 'go-test') {
    const pkgs = [
      ...new Set(
        files
          .filter((file) => file.endsWith('.go'))
          .map((file) => {
            const dir = dirname(file);
            return dir === '.' ? '.' : `./${dir}`;
          }),
      ),
    ];
    if (!pkgs.length) return undefined;
    return {
      runner,
      files,
      command: `go test ${pkgs.map(quoteArg).join(' ')}`,
    };
  }

  return undefined;
}
