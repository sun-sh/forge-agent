import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { VERSION } from '@earendil-works/pi-coding-agent';
import { matchesToken, readCookie } from './auth.js';
import { ASSETS, asset, body, HttpError, json, vendorAssets } from './http.js';

export interface AuthGateContext {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  host: string;
  port: number;
  listenPort: number;
  allowedHosts: Set<string>;
  assetRoot: string;
  token: string;
  serviceInstance?: string;
  onServiceStop?: () => void;
}

/**
 * Handles Host validation, static assets, /api/health, CSRF origin checks,
 * local token/cookie auth (/api/auth), and /api/service/stop.
 * Returns true if the HTTP response has already been written.
 */
export async function handleGatewayAuth(ctx: AuthGateContext): Promise<boolean> {
  const { request, response, url, allowedHosts, assetRoot, token, listenPort } = ctx;
  if (!request.headers.host || !allowedHosts.has(request.headers.host.toLowerCase())) {
    json(response, 421, { error: 'Unexpected local Web host' });
    return true;
  }
  const origin = 'http://' + request.headers.host.toLowerCase();
  const cookieName = 'pforge_session_' + listenPort;
  const supplied = request.headers['x-pforge-token'] ?? url.searchParams.get('token');
  const authenticated =
    matchesToken(token, supplied) ||
    matchesToken(token, readCookie(request.headers.cookie, cookieName));

  if (url.pathname === '/' || ASSETS.includes(url.pathname.slice(1))) {
    const file = vendorAssets.get(url.pathname) ?? asset(assetRoot, url.pathname);
    const content = await readFile(file);
    const type =
      extname(file) === '.html'
        ? 'text/html; charset=utf-8'
        : extname(file) === '.css'
          ? 'text/css; charset=utf-8'
          : 'text/javascript; charset=utf-8';
    if (url.pathname === '/' && authenticated)
      response.setHeader(
        'set-cookie',
        cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000',
      );
    response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    response.end(content);
    return true;
  }
  if (url.pathname === '/api/health') {
    json(response, 200, {
      ok: true,
      version: VERSION,
      ...(ctx.serviceInstance ? { instance: ctx.serviceInstance } : {}),
    });
    return true;
  }
  if (
    (request.headers.origin && request.headers.origin !== origin) ||
    request.headers['sec-fetch-site'] === 'cross-site'
  ) {
    json(response, 403, { error: 'Cross-origin local Web requests are not allowed' });
    return true;
  }
  if (url.pathname === '/api/auth' && request.method === 'POST') {
    if (!matchesToken(token, supplied)) {
      json(response, 401, {
        error: 'Local Web authorization required',
        code: 'LOCAL_AUTH_REQUIRED',
      });
      return true;
    }
    response.setHeader(
      'set-cookie',
      cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000',
    );
    json(response, 200, { ok: true });
    return true;
  }
  if (!authenticated) {
    json(response, 401, {
      error: 'Local Web authorization required',
      code: 'LOCAL_AUTH_REQUIRED',
    });
    return true;
  }
  if (url.pathname === '/api/service/stop' && request.method === 'POST') {
    const input = await body(request);
    if (!ctx.serviceInstance || input.instance !== ctx.serviceInstance || !ctx.onServiceStop)
      throw new HttpError(409, '当前服务不是此后台实例');
    json(response, 202, { accepted: true });
    setImmediate(() => ctx.onServiceStop!());
    return true;
  }
  return false;
}
