import { realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TaskArtifact } from '../task/controller.js';

export interface SessionEventRecord {
  id: number;
  event: unknown;
  bytes: number;
}

export const MAX_BODY = 10_000_000;

export function artifactFromTool(project: string, record: any): TaskArtifact | undefined {
  if (!record || !['write', 'edit'].includes(record.toolName)) return undefined;
  const candidate = record.args?.path;
  if (typeof candidate !== 'string' || !candidate.trim() || candidate.includes('\0'))
    return undefined;
  const root = resolve(project),
    target = resolve(root, candidate),
    rest = relative(root, target).replaceAll('\\', '/');
  if (!rest || rest === '..' || rest.startsWith('../') || isAbsolute(rest)) return undefined;
  if (
    rest
      .split('/')
      .some((part) =>
        ['.git', '.pforge', '.forge-agent', '.forge-agent-runtime', 'node_modules'].includes(
          part.toLowerCase(),
        ),
      )
  )
    return undefined;
  if (
    /(^|\/)(?:\.env(?:\.[^/]+)?|\.npmrc|\.netrc|auth\.json|credentials?\.json|secrets?\.json|id_(?:rsa|ed25519)|[^/]+\.(?:pem|key|p12|pfx))$/i.test(
      rest,
    )
  )
    return undefined;
  return { path: rest, operation: record.toolName === 'write' ? 'write' : 'edit' };
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(value));
}

export function attachment(
  res: ServerResponse,
  status: number,
  value: { body: string; contentType: string; filename: string },
) {
  const encoded = encodeURIComponent(value.filename);
  res.writeHead(status, {
    'content-type': value.contentType,
    'content-disposition': `attachment; filename="${value.filename.replace(/["\\\r\n]/g, '_')}"; filename*=UTF-8''${encoded}`,
    'cache-control': 'no-store',
  });
  res.end(value.body);
}

export async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += b.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Request body too large');
    chunks.push(b);
  }
  if (!chunks.length) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new HttpError(400, 'Request body must be a JSON object');
  return parsed;
}

export const ASSETS = [
  'index.html',
  'app.js',
  'style.css',
  'render.js',
  'stream.js',
  'providers.js',
  'mcp.js',
  'skills.js',
  'commands.js',
  'lifecycle.js',
  'vendor/marked.js',
  'vendor/purify.js',
];

export function asset(root: string, pathname: string) {
  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!ASSETS.includes(file)) throw new HttpError(404, 'Invalid asset path');
  return join(root, file);
}

export const vendorAssets = new Map([
  ['/vendor/marked.js', fileURLToPath(import.meta.resolve('marked'))],
  ['/vendor/purify.js', fileURLToPath(import.meta.resolve('dompurify'))],
]);

export function sse(res: ServerResponse, record: SessionEventRecord) {
  if (res.writableLength > 8_000_000) {
    res.destroy();
    return;
  }
  if (!res.destroyed && !res.writableEnded)
    res.write('id: ' + record.id + '\ndata: ' + JSON.stringify(record.event) + '\n\n');
}

export function isWithin(child: string, parent: string) {
  const rest = relative(resolve(parent), resolve(child));
  return rest === '' || (rest !== '..' && !rest.startsWith('..' + sep) && !isAbsolute(rest));
}

export async function requireDirectory(path: string) {
  const target = resolve(path);
  let info;
  try {
    info = await stat(target);
  } catch {
    throw new HttpError(400, 'Project path does not exist');
  }
  if (!info.isDirectory()) throw new HttpError(400, 'Project path is not a directory');
  // Keep one filesystem spelling at every Web boundary. On Windows the same
  // directory can arrive through a short 8.3 path, a long path, or a
  // junction. Pi's trust/settings/session stores use the path as an identity,
  // so passing aliases through here would silently split one project into
  // multiple runtimes.
  try {
    return await realpath(target);
  } catch {
    throw new HttpError(400, 'Project path cannot be resolved');
  }
}
