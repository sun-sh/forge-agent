import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { parse as parseYaml } from 'yaml';

const execFileAsync = promisify(execFile);

const MAX_DIAGNOSE_BYTES = 1_000_000;
const DEFAULT_TIMEOUT_MS = 4_000;
const MAX_DIAGNOSTIC_CHARS = 1_200;

export interface EditDiagnosticResult {
  ok: boolean;
  kind?: 'json' | 'yaml' | 'javascript' | 'python';
  message?: string;
  skipped?: boolean;
}

function isWithinRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

function trimDiagnostic(text: string): string {
  const cleaned = text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').trim();
  return cleaned.length <= MAX_DIAGNOSTIC_CHARS
    ? cleaned
    : cleaned.slice(0, MAX_DIAGNOSTIC_CHARS) + '\n... [diagnostic truncated]';
}

async function checkPythonAst(absPath: string, timeoutMs: number): Promise<EditDiagnosticResult> {
  const script =
    'import ast, sys\n' +
    'p = sys.argv[1]\n' +
    'src = open(p, "r", encoding="utf-8", errors="replace").read()\n' +
    'ast.parse(src, filename=p)\n';
  const candidates = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['-c', script, absPath], {
        timeout: timeoutMs,
        maxBuffer: 256_000,
        windowsHide: true,
      });
      return { ok: true, kind: 'python' };
    } catch (error) {
      const err = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string; killed?: boolean };
      if (err.code === 'ENOENT') continue;
      if (err.killed) return { ok: true, kind: 'python', skipped: true };
      const detail = (err.stderr || err.stdout || err.message || 'Python syntax error').trim();
      if (/SyntaxError|IndentationError|TabError/.test(detail)) {
        return { ok: false, kind: 'python', message: trimDiagnostic(detail) };
      }
      // Missing interpreter shim (e.g. Windows Store alias) or environment issue: never false-alarm.
      return { ok: true, kind: 'python', skipped: true };
    }
  }
  return { ok: true, kind: 'python', skipped: true };
}

async function checkNodeSyntax(absPath: string, timeoutMs: number): Promise<EditDiagnosticResult> {
  try {
    await execFileAsync(process.execPath, ['--check', absPath], {
      timeout: timeoutMs,
      maxBuffer: 256_000,
      windowsHide: true,
    });
    return { ok: true, kind: 'javascript' };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string; killed?: boolean };
    if (err.killed || err.code === 'ENOENT') return { ok: true, kind: 'javascript', skipped: true };
    const detail = (err.stderr || err.stdout || err.message || 'JavaScript syntax error').trim();
    return { ok: false, kind: 'javascript', message: trimDiagnostic(detail) };
  }
}

/**
 * Zero-side-effect syntax check run right after `write` / `edit`.
 * Never creates `__pycache__`, `.pyc`, or temporary files inside the workspace.
 * Returns `{ ok: true }` silently when valid or unsupported; only surfaces concrete syntax errors.
 */
export async function diagnoseEditedFile(
  projectRoot: string,
  rawPath: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<EditDiagnosticResult> {
  if (!rawPath || !rawPath.trim()) return { ok: true, skipped: true };
  const canonicalRoot = resolve(projectRoot);
  const absPath = isAbsolute(rawPath) ? resolve(rawPath) : resolve(canonicalRoot, rawPath);
  if (!isWithinRoot(canonicalRoot, absPath)) return { ok: true, skipped: true };

  const ext = extname(absPath).toLowerCase();
  if (!['.json', '.yaml', '.yml', '.js', '.mjs', '.cjs', '.py'].includes(ext)) {
    return { ok: true, skipped: true };
  }

  try {
    const info = await stat(absPath);
    if (!info.isFile() || info.size > MAX_DIAGNOSE_BYTES) return { ok: true, skipped: true };
  } catch {
    return { ok: true, skipped: true };
  }

  if (ext === '.json') {
    try {
      const content = await readFile(absPath, 'utf8');
      JSON.parse(content);
      return { ok: true, kind: 'json' };
    } catch (error) {
      return {
        ok: false,
        kind: 'json',
        message: trimDiagnostic(error instanceof Error ? error.message : String(error)),
      };
    }
  }

  if (ext === '.yaml' || ext === '.yml') {
    try {
      const content = await readFile(absPath, 'utf8');
      parseYaml(content);
      return { ok: true, kind: 'yaml' };
    } catch (error) {
      return {
        ok: false,
        kind: 'yaml',
        message: trimDiagnostic(error instanceof Error ? error.message : String(error)),
      };
    }
  }

  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return checkNodeSyntax(absPath, timeoutMs);
  }

  if (ext === '.py') {
    return checkPythonAst(absPath, timeoutMs);
  }

  return { ok: true, skipped: true };
}
