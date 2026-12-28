import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HARNESS_SOURCES } from './swebench-protocol.mjs';

const harnessFiles = new Set(HARNESS_SOURCES.map((file) => file.replaceAll('/', '__')));

// Keep just the signals read by retainedExecutionFailure. In particular, a
// model descriptor can contain the provider URL even in a benchmark session.
export function gradingSnapshot(snapshot) {
  if (!snapshot?.task) return null;
  const { task } = snapshot;
  const last = snapshot.messages?.findLast((message) => message.role === 'assistant');
  return {
    format: 'forge-grading-snapshot-v1',
    running: Boolean(snapshot.running),
    task: {
      status: task.status,
      startedAt: task.startedAt,
      finalization: task.finalization,
      error: task.error || snapshot.error ? '[diagnostic omitted]' : undefined,
      verification: { status: task.verification?.status },
    },
    messages: last?.stopReason === 'error' ? [{ role: 'assistant', stopReason: 'error' }] : [],
    subagents: (snapshot.subagents ?? [])
      .filter((child) => child.purpose === 'review_gate' && child.status === 'failed')
      .map((child) => ({
        purpose: 'review_gate', status: 'failed', startedAt: child.startedAt,
        errorCode: child.errorCode === 'invalid_review' ? 'invalid_review' : undefined,
        budget: { exceededReason: Boolean(child.budget?.exceededReason) },
      })),
  };
}

// Paths are relative to the run directory. Do not recursively upload the
// controller requests, session history, provider errors or command logs.
function artifactKind(path) {
  if (/^(?:report|source-report)\.json$/.test(path)) return 'report';
  if (/^(?:package-identity\.json|forge-agent-[\w.-]+\.tgz|resolution-vs-forge\.tsv)$/.test(path)) return 'copy';
  const harness = path.match(/^(?:regrade-code\/)?harness\/([\w.-]+)$/)?.[1];
  if (harnessFiles.has(harness)) return 'copy';
  const file = path.match(/^executions\/[\w.-]+\/(.+)$/)?.[1];
  if (file === 'snapshot.json') return 'snapshot';
  if (file === 'execution.json' || file === 'official/assessment.json') return 'report';
  if (file === 'prediction.patch' || /^official\/logs\/evaluation\/[\w./-]+\/report\.json$/.test(file)) return 'copy';
}

function publicReport(key, value) {
  if (/^(?:modelConfiguration|baseUrl|providerBaseUrl|headers|apiKey|diagnostic|session|sessionFile|messages|entries|rawPrompt|parentRun|reusedFrom)$/i.test(key)) return undefined;
  if (value && /^(?:error|taskError|transportError|patchError|exceededReason|reason)$/.test(key)) {
    // Keep machine-readable failure codes. Free text can include private URLs.
    if (key === 'reason' && /^[a-z_]+$/.test(value)) return value;
    return '[diagnostic omitted]';
  }
  return value;
}

export async function stageEvidence(root, mode, protectedValues = []) {
  if (!['real', 'regrade'].includes(mode)) throw new Error('Expected real or regrade');
  const run = mode === 'real' ? 'swebench-real-run' : 'swebench-regraded';
  const validation = mode === 'real' ? 'swebench-real-validation' : 'regrade-source/swebench-real-validation';
  const output = join(root, 'swebench-artifact');
  await mkdir(output); // no stale files from a previous attempt
  const projected = [];
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
  async function stage(path, kind) {
    const original = await readFile(join(root, path));
    let bytes = original;
    if (kind === 'snapshot') bytes = Buffer.from(JSON.stringify(gradingSnapshot(JSON.parse(bytes))));
    if (kind === 'report') bytes = Buffer.from(JSON.stringify(JSON.parse(bytes), publicReport, 2) + '\n');
    if (protectedValues.some((value) => value && (bytes.includes(value) || path.includes(value)))) {
      throw new Error('Refusing to publish private benchmark configuration');
    }
    if (!original.equals(bytes)) {
      projected.push({ path, originalSha256: digest(original), publishedSha256: digest(bytes) });
    }
    await mkdir(dirname(join(output, path)), { recursive: true });
    await writeFile(join(output, path), bytes, { flag: 'wx' });
  }
  // Validation runs before the model. Preserve the exact fingerprint used by
  // the regrader, even if the model preflight or execution later failed.
  await stage(validation + '/cohort-validation.json', 'copy');
  async function walk(prefix) {
    for (const entry of await readdir(join(root, run, prefix), { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isDirectory()) await walk(path + '/');
      else if (entry.isFile()) {
        const kind = artifactKind(path);
        if (kind) await stage(run + '/' + path, kind);
      }
    }
  }
  const entries = await readdir(root, { withFileTypes: true });
  if (entries.some((entry) => entry.name === run && entry.isDirectory())) await walk('');
  // A sanitized source report may differ from the bytes hashed by a regrader.
  await writeFile(join(output, 'projection.json'), JSON.stringify({ version: 1, projected }, null, 2) + '\n');
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await stageEvidence(resolve('.forge-agent'), process.argv[2],
    [process.env.BENCHMARK_API_KEY, process.env.BENCHMARK_BASE_URL]);
}
