import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createExecutionState } from '../src/task/controller.js';
import { finalizeExecution, pendingExecutionState } from '../src/task/lifecycle.js';
import { createModelOutputGuard } from '../src/task/output-guard.js';
import { taskResult } from '../src/task/result.js';
import { captureProtectedPaths, compareProtectedPaths } from '../src/verification/protected.js';

describe('fault injection: finalization, cancellation, and protected paths', () => {
  it('never publishes terminal success when checkpoint seal fails', async () => {
    const task = createExecutionState('Fix bug', { workflow: 'direct', mode: 'agent' });
    task.status = 'completed';
    task.phase = 'complete';
    expect(pendingExecutionState(task, true)?.finalization).toBe('pending');
    expect(pendingExecutionState(task, true)?.status).toBe('running');

    let persisted: typeof task | undefined;
    const outcome = await finalizeExecution({
      current: () => task,
      signals: () => ({ outcome: 'completed' }),
      prepare: async () => {},
      pendingProposals: async () => false,
      seal: async () => {
        throw new Error('simulated ENOSPC during checkpoint seal');
      },
      restore: () => {},
      persist: (next) => {
        persisted = next;
      },
      flush: async () => {},
    });

    expect(outcome.error).toContain('ENOSPC');
    expect(outcome.task?.status).toBe('failed');
    expect(outcome.task?.finalization).toBe('failed');
    expect(persisted?.status).toBe('failed');
    expect(taskResult(outcome.task!).deliveryState).toBe('blocked');
  });

  it('publishes explicit failed live state when final flush throws on disk failure', async () => {
    const task = createExecutionState('Write patch', { workflow: 'direct', mode: 'agent' });
    task.status = 'completed';
    task.phase = 'complete';

    const outcome = await finalizeExecution({
      current: () => task,
      signals: () => ({ outcome: 'completed' }),
      prepare: async () => {},
      pendingProposals: async () => false,
      seal: async () => {},
      restore: () => {},
      persist: () => {},
      flush: async () => {
        throw new Error('EIO: simulated disk write failure');
      },
    });

    expect(outcome.error).toContain('EIO');
    expect(outcome.task?.status).toBe('failed');
    expect(outcome.task?.finalization).toBe('failed');
    expect(taskResult(outcome.task!).status).toBe('blocked');
  });

  it('never retries output-guard continuation after abort signal fires', () => {
    const handlers = new Map<string, (...args: any[]) => any>();
    const guard = createModelOutputGuard({
      executionId: () => 'exec-' + randomUUID(),
      active: () => true,
      phase: () => 'implement',
      onFailure: () => {},
    });
    guard.extension({
      on: (event: string, fn: (...args: any[]) => any) => handlers.set(event, fn),
      appendEntry: () => {},
    } as any);

    handlers.get('before_agent_start')!();
    handlers.get('message_end')!({ message: { role: 'assistant', stopReason: 'length', content: [] } });
    const result = handlers.get('agent_before_settle')!(
      { outcome: 'completed', continue: false },
      { signal: { aborted: true }, ui: { notify: () => {} } },
    );
    expect(result).toBeUndefined();
  });

  it('blocks delivery when a protected path contains a symlink', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-fault-protected-'));
    try {
      const outside = join(root, 'outside');
      const testsDir = join(root, 'tests');
      await mkdir(outside, { recursive: true });
      await writeFile(join(outside, 'secret.txt'), 'secret');
      const baseline = await captureProtectedPaths(root, ['tests/link']);
      expect(baseline.complete).toBe(true);

      await mkdir(testsDir, { recursive: true });
      await symlink(outside, join(testsDir, 'link'), process.platform === 'win32' ? 'junction' : 'dir');

      const after = await captureProtectedPaths(root, ['tests/link']);
      expect(after.complete).toBe(false);
      expect(after.reason).toContain('links');
      expect(compareProtectedPaths(baseline, after).status).toBe('unconfirmed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
