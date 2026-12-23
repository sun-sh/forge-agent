/**
 * Bounded reading guard for the read-only `inspect` phase.
 *
 * Prevents models from sequentially paging entire multi-thousand-line source
 * files into context before implementation begins (which triggers premature
 * context compaction and multiplies token usage by 10x-25x).
 *
 * Identical repeated reads of the same small range are intentionally left to
 * `TaskProgress` so its unchanged-evidence stall detector keeps working.
 */

export interface InspectGuardLimits {
  warnDistinctFileReads: number;
  maxDistinctFileReads: number;
  maxFileChars: number;
  warnTotalChars: number;
  maxTotalChars: number;
  maxSingleReadChars: number;
}

export const DEFAULT_INSPECT_GUARD_LIMITS: InspectGuardLimits = {
  warnDistinctFileReads: 3,
  maxDistinctFileReads: 4,
  maxFileChars: 40_000,
  warnTotalChars: 48_000,
  maxTotalChars: 96_000,
  maxSingleReadChars: 16_000,
};

function readMeta(input: unknown): { path?: string; windowKey: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { windowKey: '' };
  }
  const record = input as Record<string, unknown>;
  const raw = record['path'];
  const path =
    typeof raw === 'string' && raw.trim()
      ? raw.trim().replaceAll('\\', '/').replace(/^\.\//, '')
      : undefined;
  const offset = record['offset'] ?? record['startLine'] ?? '';
  const limit = record['limit'] ?? record['endLine'] ?? '';
  return { path, windowKey: `${path ?? ''}:${String(offset)}:${String(limit)}` };
}

export function clipInspectReadText(
  text: string,
  maxChars = DEFAULT_INSPECT_GUARD_LIMITS.maxSingleReadChars,
): { text: string; clipped: boolean } {
  if (text.length <= maxChars) return { text, clipped: false };
  const marker =
    '\n\n[Forge inspect guard: large file read clipped to focused excerpt. Use grep to locate exact line numbers and read a small offset/limit window (<=150 lines) instead of paging the whole file.]\n\n';
  const budget = Math.max(200, maxChars - marker.length);
  const head = Math.floor(budget * 0.65);
  const tail = budget - head;
  return {
    text: text.slice(0, head) + marker + text.slice(-tail),
    clipped: true,
  };
}

export class InspectReadGuard {
  private readonly fileWindows = new Map<string, Set<string>>();
  private readonly fileChars = new Map<string, number>();
  private readonly seenWindows = new Set<string>();
  private totalChars = 0;
  private totalWarned = false;
  private activeKey = '';

  constructor(private readonly limits: InspectGuardLimits = DEFAULT_INSPECT_GUARD_LIMITS) {}

  reset(key = '') {
    this.fileWindows.clear();
    this.fileChars.clear();
    this.seenWindows.clear();
    this.totalChars = 0;
    this.totalWarned = false;
    this.activeKey = key;
  }

  private syncKey(key: string) {
    if (key !== this.activeKey) this.reset(key);
  }

  /** Called on `tool_call` while in `inspect` phase. Non-terminating block lets the model hand off. */
  beforeToolCall(
    toolName: string,
    input: unknown,
    key: string,
  ): { block: true; terminate: false; reason: string } | undefined {
    this.syncKey(key);
    if (toolName !== 'read') return undefined;
    const { path, windowKey } = readMeta(input);
    // Let TaskProgress handle identical repeated reads of an already-observed window.
    if (windowKey && this.seenWindows.has(windowKey)) return undefined;

    if (this.totalChars >= this.limits.maxTotalChars) {
      return {
        block: true,
        terminate: false,
        reason:
          'Inspect read budget reached (' +
          this.totalChars +
          ' chars). Stop reading more files and return the concise inspection JSON handoff now; you can read additional lines during implementation.',
      };
    }
    if (path) {
      const distinct = this.fileWindows.get(path)?.size ?? 0;
      const chars = this.fileChars.get(path) ?? 0;
      if (distinct >= this.limits.maxDistinctFileReads || chars >= this.limits.maxFileChars) {
        return {
          block: true,
          terminate: false,
          reason:
            `Inspect paging limit reached for "${path}" (${distinct} windows, ${chars} chars). ` +
            'Use grep to locate exact symbol/line numbers or return the concise inspection JSON handoff now.',
        };
      }
    }
    return undefined;
  }

  /** Called on `tool_result` while in `inspect` phase. Clips oversized reads and returns an optional notice. */
  afterToolResult(
    toolName: string,
    input: unknown,
    content: ReadonlyArray<{ type: string; text?: string }>,
    key: string,
  ): { content?: Array<{ type: string; text?: string }>; notice?: string } {
    this.syncKey(key);
    if (toolName !== 'read') return {};
    const { path, windowKey } = readMeta(input);
    const isRepeat = Boolean(windowKey && this.seenWindows.has(windowKey));
    if (windowKey) this.seenWindows.add(windowKey);

    let clipped = false;
    let observedChars = 0;
    const nextContent = content.map((part) => {
      if (part.type !== 'text' || typeof part.text !== 'string') return part;
      const result = clipInspectReadText(part.text, this.limits.maxSingleReadChars);
      if (result.clipped) clipped = true;
      observedChars += result.text.length;
      return { ...part, text: result.text };
    });

    if (isRepeat) {
      return clipped ? { content: nextContent } : {};
    }

    let distinctCount = 0;
    if (path) {
      let windows = this.fileWindows.get(path);
      if (!windows) {
        windows = new Set<string>();
        this.fileWindows.set(path, windows);
      }
      windows.add(windowKey);
      distinctCount = windows.size;
      this.fileChars.set(path, (this.fileChars.get(path) ?? 0) + observedChars);
    }
    this.totalChars += observedChars;

    const notices: string[] = [];
    if (path && distinctCount === this.limits.warnDistinctFileReads) {
      notices.push(
        `You have paged "${path}" across ${distinctCount} windows during inspect. Stop paging sequentially; use grep to jump to exact line numbers and return the inspection JSON handoff once affected paths are known.`,
      );
    }
    if (!this.totalWarned && this.totalChars >= this.limits.warnTotalChars) {
      this.totalWarned = true;
      notices.push(
        `Inspect read budget is high (${this.totalChars}/${this.limits.maxTotalChars} chars). Finalize your concise inspection JSON handoff soon instead of reading full files.`,
      );
    }
    const notice = notices.length ? notices.join(' ') : undefined;
    if (!clipped && !notice) return {};
    return {
      content: clipped ? nextContent : undefined,
      notice,
    };
  }

  snapshot() {
    return {
      totalChars: this.totalChars,
      files: Object.fromEntries([...this.fileWindows.entries()].map(([k, v]) => [k, v.size])),
    };
  }
}
