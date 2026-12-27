// Headless browser for the Web smoke tests and the local Direct delivery demo.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

// Pi fixtures can redirect HOME and USERPROFILE. On Windows Edge still needs the
// original OS profile to resolve its system paths. Browser data stays in --user-data-dir.
const profile = Object.fromEntries(
  ['USERPROFILE', 'HOME'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]),
);

export async function launchTestBrowser(temporary, failures) {
  const candidates = [
    process.env.FORGE_AGENT_TEST_BROWSER,
    process.env.PFORGE_TEST_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ];
  const executable = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!executable)
    throw new Error('Set FORGE_AGENT_TEST_BROWSER to a Chromium browser executable.');

  let socket, child;
  const close = async () => {
    socket?.close();
    if (child && child.exitCode === null) {
      child.kill();
      await Promise.race([
        new Promise((done) => child.once('exit', done)),
        new Promise((done) => setTimeout(done, 3000)),
      ]);
    }
  };
  try {
    const browserProfile = join(temporary, 'browser');
    await mkdir(browserProfile, { recursive: true });
    child = spawn(
      executable,
      [
        '--headless=new',
        ...(process.platform === 'linux' && process.env.CI
          ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-software-rasterizer']
          : []),
        '--disable-gpu',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--disable-extensions',
        '--no-first-run',
        '--no-default-browser-check',
        '--remote-debugging-port=0',
        '--user-data-dir=' + browserProfile,
        'about:blank',
      ],
      {
        env: { ...process.env, ...profile },
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    const startupTimeoutMs = process.platform === 'linux' && process.env.CI ? 30000 : 15000;
    const endpoint = await new Promise((ready, reject) => {
      let buffer = '';
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(portPoller);
        fn(value);
      };
      const activePortPath = join(browserProfile, 'DevToolsActivePort');
      const portPoller = setInterval(() => {
        try {
          if (!existsSync(activePortPath)) return;
          const lines = readFileSync(activePortPath, 'utf8').trim().split(/\r?\n/);
          if (lines.length >= 2 && /^\d+$/.test(lines[0])) {
            finish(ready, `ws://127.0.0.1:${lines[0]}${lines[1]}`);
          }
        } catch {
          // File may still be written.
        }
      }, 200);
      const timer = setTimeout(
        () =>
          finish(
            reject,
            new Error(
              'Headless browser startup timed out' + (buffer ? '\n' + buffer.slice(-800) : ''),
            ),
          ),
        startupTimeoutMs,
      );
      child.once('error', (error) => finish(reject, error));
      child.stderr.on('data', (chunk) => {
        buffer += chunk;
        const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) finish(ready, match[1]);
      });
      child.once('exit', (code, signal) =>
        finish(
          reject,
          new Error(
            'Browser exited: ' +
              code +
              (signal ? ' (' + signal + ')' : '') +
              (buffer ? '\n' + buffer.slice(-800) : ''),
          ),
        ),
      );
    });
    const targets = await (await fetch('http://' + new URL(endpoint).host + '/json/list')).json();
    socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((ready, reject) => {
      socket.addEventListener('open', ready, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let sequence = 0;
    const pending = new Map();
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Runtime.exceptionThrown')
        failures.push(
          message.params.exceptionDetails.exception?.description ||
            message.params.exceptionDetails.text,
        );
      if (!message.id) return;
      const handler = pending.get(message.id);
      if (!handler) return;
      pending.delete(message.id);
      clearTimeout(handler.timer);
      if (message.error) handler.reject(new Error(JSON.stringify(message.error)));
      else handler.resolve(message.result);
    });
    const cdp = (method, params = {}) =>
      new Promise((resolveCall, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(method + ' timed out'));
        }, 15000);
        pending.set(id, { resolve: resolveCall, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async (expression) => {
      const result = await cdp('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const waitFor = async (expression, timeoutMs = 20000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evaluate(expression)) return;
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
      }
      throw new Error(
        'Page condition timed out: ' +
          expression +
          (expression.includes('mcp-feedback')
            ? ' · feedback=' +
              (await evaluate("document.getElementById('mcp-feedback')?.textContent || ''"))
            : ''),
      );
    };

    return { cdp, evaluate, waitFor, close };
  } catch (error) {
    await close();
    throw error;
  }
}
