import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildDockerRunArgs, sandboxConfigSchema } from '../src/tools/sandbox.js';

describe('optional Docker container sandbox', () => {
  it('builds hardened docker run args without leaking host environment or network', () => {
    const cwd = join(tmpdir(), 'forge-sandbox-ws');
    const args = buildDockerRunArgs({
      command: 'npm test',
      cwd,
      config: { mode: 'docker', image: 'node:22-bookworm-slim' },
    });

    expect(args.slice(0, 3)).toEqual(['run', '--rm', '--init']);
    expect(args).toContain('--network');
    expect(args[args.indexOf('--network') + 1]).toBe('none');
    expect(args).toContain('--cap-drop=ALL');
    expect(args).toContain('--security-opt=no-new-privileges:true');
    expect(args).toContain('--read-only');
    expect(args).toContain(`${resolve(cwd)}:/workspace:rw`);
    expect(args).toContain('/workspace');
    expect(args.slice(-4)).toEqual(['node:22-bookworm-slim', 'sh', '-lc', 'npm test']);
    // Must never forward host credentials or secrets
    expect(args.join(' ')).not.toContain('API_KEY');
    expect(args.join(' ')).not.toContain('.forge-agent');
  });

  it('rejects unsafe image references and out-of-range resource bounds', () => {
    expect(sandboxConfigSchema.safeParse({ mode: 'docker', image: '--privileged evil' }).success).toBe(false);
    expect(sandboxConfigSchema.safeParse({ mode: 'docker', image: 'node:22; rm -rf /' }).success).toBe(false);
    expect(sandboxConfigSchema.safeParse({ mode: 'docker', memoryMb: 16 }).success).toBe(false);
    expect(sandboxConfigSchema.safeParse({ mode: 'docker', pidsLimit: 5 }).success).toBe(false);
  });

  it('loads optional sandbox config cleanly from forge-agent.json while remaining backward-compatible', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-sandbox-cfg-'));
    try {
      await writeFile(
        join(root, 'forge-agent.json'),
        JSON.stringify({
          verify: [{ name: 'unit', command: 'npm test' }],
          sandbox: {
            mode: 'docker',
            image: 'python:3.11-slim',
            network: 'none',
            memoryMb: 1024,
            cpus: 1.5,
          },
        }),
      );
      const loaded = loadConfig(root);
      expect(loaded.config.sandbox).toEqual({
        mode: 'docker',
        image: 'python:3.11-slim',
        network: 'none',
        memoryMb: 1024,
        cpus: 1.5,
        pidsLimit: 256,
        readOnlyRoot: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
