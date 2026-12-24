import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const execFileAsync = promisify(execFile);

export const sandboxConfigSchema = z
  .object({
    mode: z.enum(['host', 'docker']).default('host'),
    image: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/, 'must be a valid OCI container image reference')
      .default('node:22-bookworm-slim'),
    network: z.enum(['none', 'bridge']).default('none'),
    memoryMb: z.number().int().min(128).max(32_768).default(2048),
    cpus: z.number().min(0.25).max(16).default(2),
    pidsLimit: z.number().int().min(32).max(4096).default(256),
    readOnlyRoot: z.boolean().default(true),
  })
  .strict();

export type SandboxConfig = z.infer<typeof sandboxConfigSchema>;

export interface DockerRunOptions {
  command: string;
  cwd: string;
  config: Partial<SandboxConfig> & { mode: 'docker' };
}

/**
 * Builds hardened, deterministic `docker run` arguments for isolated workspace execution.
 *
 * Security invariants:
 * - Mounts ONLY the resolved workspace directory at `/workspace`.
 * - Defaults to `--network=none`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`.
 * - Bounded memory, CPU, and PID limits; optional read-only rootfs with bounded `/tmp`.
 * - Never forwards host environment variables, credentials, or `~/.forge-agent`.
 */
export function buildDockerRunArgs(options: DockerRunOptions): string[] {
  const cfg = sandboxConfigSchema.parse(options.config);
  if (cfg.mode !== 'docker') {
    throw new Error('buildDockerRunArgs requires sandbox mode "docker".');
  }
  if (!options.command || !options.command.trim()) {
    throw new Error('Sandbox command cannot be empty.');
  }
  const workspace = resolve(options.cwd);
  if (/[\x00\r\n]/.test(workspace)) {
    throw new Error('Workspace path contains unsupported control characters.');
  }

  const args = [
    'run',
    '--rm',
    '--init',
    '--network',
    cfg.network,
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--pids-limit',
    String(cfg.pidsLimit),
    '--memory',
    `${cfg.memoryMb}m`,
    '--cpus',
    String(cfg.cpus),
  ];

  if (cfg.readOnlyRoot) {
    args.push('--read-only', '--tmpfs', '/tmp:rw,nosuid,size=256m');
  }

  args.push(
    '-v',
    `${workspace}:/workspace:rw`,
    '-w',
    '/workspace',
    '-e',
    'CI=true',
    '-e',
    'HOME=/tmp',
    '-e',
    'TERM=dumb',
    cfg.image,
    'sh',
    '-lc',
    options.command,
  );
  return args;
}

export async function detectDockerAvailability(
  timeoutMs = 3_000,
): Promise<{ available: boolean; version?: string; error?: string }> {
  try {
    const { stdout } = await execFileAsync('docker', ['info', '--format', '{{.ServerVersion}}'], {
      timeout: timeoutMs,
      maxBuffer: 64_000,
      windowsHide: true,
    });
    const version = stdout.trim();
    return version ? { available: true, version } : { available: false, error: 'Empty Docker version' };
  } catch (error) {
    return {
      available: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
