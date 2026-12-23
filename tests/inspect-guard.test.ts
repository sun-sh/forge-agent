import { describe, expect, it } from 'vitest';
import { clipInspectReadText, InspectReadGuard } from '../src/task/inspect-guard.js';

describe('InspectReadGuard', () => {
  it('clips oversized read outputs cleanly in inspect phase', () => {
    const big = 'A'.repeat(15_000) + 'MIDDLE' + 'Z'.repeat(15_000);
    const result = clipInspectReadText(big, 16_000);
    expect(result.clipped).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(16_000);
    expect(result.text).toContain('Forge inspect guard');
    expect(result.text.startsWith('A')).toBe(true);
    expect(result.text.endsWith('Z')).toBe(true);
  });

  it('warns on sequential distinct-window paging and blocks non-terminally at the limit', () => {
    const guard = new InspectReadGuard({
      warnDistinctFileReads: 2,
      maxDistinctFileReads: 3,
      maxFileChars: 100_000,
      warnTotalChars: 100_000,
      maxTotalChars: 200_000,
      maxSingleReadChars: 16_000,
    });

    expect(
      guard.beforeToolCall('read', { path: 'xarray/core/dataarray.py', offset: 1 }, 'task-1'),
    ).toBeUndefined();
    const first = guard.afterToolResult(
      'read',
      { path: 'xarray/core/dataarray.py', offset: 1 },
      [{ type: 'text', text: 'chunk1' }],
      'task-1',
    );
    expect(first.notice).toBeUndefined();

    const second = guard.afterToolResult(
      'read',
      { path: 'xarray/core/dataarray.py', offset: 500 },
      [{ type: 'text', text: 'chunk2' }],
      'task-1',
    );
    expect(second.notice).toContain('2 windows');

    guard.afterToolResult(
      'read',
      { path: 'xarray/core/dataarray.py', offset: 1000 },
      [{ type: 'text', text: 'chunk3' }],
      'task-1',
    );

    const blocked = guard.beforeToolCall(
      'read',
      { path: 'xarray/core/dataarray.py', offset: 1500 },
      'task-1',
    );
    expect(blocked).toMatchObject({ block: true, terminate: false });
    expect(blocked?.reason).toContain('xarray/core/dataarray.py');

    // Identical repeated reads of an already-seen window remain delegated to TaskProgress
    expect(
      guard.beforeToolCall('read', { path: 'xarray/core/dataarray.py', offset: 1 }, 'task-1'),
    ).toBeUndefined();

    // grep remains allowed even when read limit on a file is reached
    expect(guard.beforeToolCall('grep', { pattern: 'foo' }, 'task-1')).toBeUndefined();
  });

  it('enforces total character budget and resets on new task key', () => {
    const guard = new InspectReadGuard({
      warnDistinctFileReads: 10,
      maxDistinctFileReads: 20,
      maxFileChars: 1000,
      warnTotalChars: 500,
      maxTotalChars: 1000,
      maxSingleReadChars: 600,
    });

    const r1 = guard.afterToolResult(
      'read',
      { path: 'a.py', offset: 1 },
      [{ type: 'text', text: 'x'.repeat(550) }],
      'task-a',
    );
    expect(r1.notice).toContain('Inspect read budget is high');

    guard.afterToolResult(
      'read',
      { path: 'b.py', offset: 1 },
      [{ type: 'text', text: 'y'.repeat(500) }],
      'task-a',
    );

    const blocked = guard.beforeToolCall('read', { path: 'c.py', offset: 1 }, 'task-a');
    expect(blocked).toMatchObject({ block: true, terminate: false });
    expect(blocked?.reason).toContain('Inspect read budget reached');

    // Switching task key resets counters cleanly
    expect(guard.beforeToolCall('read', { path: 'c.py', offset: 1 }, 'task-b')).toBeUndefined();
  });
});
