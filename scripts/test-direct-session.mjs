// Run these fixtures in their own Node process. The only model is a scripted
// loopback server. Pi executes the file edits and the real project commands.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import assert from 'node:assert/strict';

export async function withDirectFixture(run) {
  const temp = await mkdtemp(join(tmpdir(), 'forge-direct-demo-'));
  const home = join(temp, 'home');
  await mkdir(home);
  Object.assign(process.env, {
    FORGE_AGENT_HOME: home,
    PFORGE_HOME: home,
    PI_CODING_AGENT_DIR: home,
    PI_CODING_AGENT_SESSION_DIR: join(home, 'sessions'),
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    PI_SKIP_VERSION_CHECK: '1',
  });

  let answer = '',
    actions = [],
    turns = 0,
    sequence = 0,
    sawNudge = false;
  const fixture = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const input = JSON.parse(body);
    const shell = input.tools?.find((t) => ['powershell', 'bash'].includes(t.function.name))
      ?.function.name;
    if (JSON.stringify(input.messages.at(-1)).includes('HOST DIRECT EVIDENCE GATE'))
      sawNudge = true;
    const action = actions.shift();
    const call =
      typeof action === 'string' ? { name: shell, arguments: { command: action } } : action;
    turns++;
    const delta = call
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call-' + ++sequence,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.arguments) },
            },
          ],
        }
      : { role: 'assistant', content: answer };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [part, finish] of [
      [delta, null],
      [{}, call ? 'tool_calls' : 'stop'],
    ]) {
      const chunk = {
        id: 'local-fixture',
        choices: [{ index: 0, delta: part, finish_reason: finish }],
      };
      res.write('data: ' + JSON.stringify(chunk) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  });
  let server;

  try {
    const { startWebConsole } = await import(pathToFileURL(resolve('dist/web/server.js')).href);
    await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
    await writeFile(
      join(home, 'models.json'),
      JSON.stringify({
        providers: {
          fixture: {
            baseUrl: 'http://127.0.0.1:' + fixture.address().port + '/v1',
            api: 'openai-completions',
            apiKey: 'local-test',
            models: [{ id: 'model', name: '本地模拟模型' }],
          },
        },
      }),
    );

    async function setup(name, files, verify, gitProject) {
      const project = join(temp, name);
      await mkdir(project);
      for (const [file, content] of Object.entries(files)) {
        await mkdir(dirname(join(project, file)), { recursive: true });
        await writeFile(join(project, file), content);
      }
      if (verify) {
        await writeFile(
          join(project, 'forge-agent.json'),
          JSON.stringify({ verify, verifyRetries: 0 }),
        );
      }
      if (!gitProject) return project;
      const git = (...args) =>
        execFileSync('git', args, { cwd: project, windowsHide: true, stdio: 'pipe' });
      git('init', '-q');
      git('add', '.');
      git(
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'baseline',
      );
      return project;
    }
    const api = async (path, payload) => {
      const r = await fetch(new URL(server.url).origin + '/api/' + path, {
        headers: { 'x-pforge-token': server.token, 'content-type': 'application/json' },
        ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(60000),
      });
      const response = await r.json();
      if (!r.ok) throw Error(response.error ?? 'HTTP ' + r.status);
      return response;
    };

    async function execute({
      name,
      files,
      verify,
      steps,
      message,
      gitProject = true,
      reply = 'Fixture response.',
    }) {
      const project = await setup(name, files, verify, gitProject);
      if (!server) server = await startWebConsole({ cwd: project, port: 0 });
      await api('projects/trust', { path: project, trusted: true });
      const session = await api('session', { project, model: 'fixture/model', mode: 'agent' });
      return runSession(session.id, project, steps, reply, '/prompt', {
        message,
        workflow: 'direct',
      });
    }

    async function recheck({ snapshot, project }, steps, trigger) {
      const result = await runSession(
        snapshot.id,
        project,
        steps,
        'Rechecked.',
        'tasks/' + snapshot.task.id + '/recheck',
        {},
        trigger,
        snapshot.task.id,
      );
      assert.equal(result.snapshot.task.resumeOf, snapshot.task.id);
      return result;
    }

    async function runSession(
      sessionId,
      project,
      steps,
      reply,
      action,
      payload,
      trigger,
      previousId,
    ) {
      sawNudge = false;
      turns = 0;
      answer = reply;
      actions = [...steps];
      const key = 'sessions/' + sessionId;
      if (trigger) await trigger();
      else await api(action === '/prompt' ? key + action : action, payload);
      const start = Date.now();
      let snapshot;
      do {
        await pause(100);
        snapshot = await api(key);
        if (Date.now() - start > 60000) throw Error('Direct fixture timed out');
      } while (snapshot.running || !snapshot.task || snapshot.task.id === previousId);

      assert.equal(actions.length, 0, 'Fixture did not execute all tool calls');
      const saved = await api('tasks/' + snapshot.task.id);
      assert.equal(saved.status, snapshot.task.status);
      assert.deepEqual(saved.directEvidence, snapshot.task.directEvidence);
      assert.deepEqual(saved.result, snapshot.task.result);
      return { project, snapshot, turns, sawNudge, url: server.url };
    }
    return await run({ execute, recheck, api, temp });
  } finally {
    try {
      await server?.close();
    } finally {
      if (fixture.listening) {
        fixture.closeAllConnections();
        await new Promise((resolve) => fixture.close(resolve));
      }
      await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
    }
  }
}
