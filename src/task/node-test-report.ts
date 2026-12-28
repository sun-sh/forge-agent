import { directTestCommand } from './direct-test-command.js';

type Outcome = 'passed' | 'failed' | 'zero_tests' | 'unknown';
export interface NodeTestReport {
  outcome: Outcome;
  someSkipped: boolean;
  // Only used in memory when replaying the selected Pi branch. Never copy
  // arbitrary case names or runner output into the durable task summary.
  cases?: { passed: Set<string>; failed: Set<string> };
}

const MAX_CASES = 500;
const MAX_NAME = 512;

/** Read the Node TAP/spec counts as a unit. An individual "pass" line,
 * a passing file wrapper or an inconsistent summary is not a passing case. */
export function nodeTestReport(
  command: string,
  plain: string,
  projectRoot?: string,
): NodeTestReport | undefined {
  const counts = new Map<string, number>();
  let invalid = false;
  let failed = false;
  let first = -1;
  let marker = '';
  for (const match of plain.matchAll(
    /^(#|ℹ)[ \t]+(tests|suites|pass|fail|cancelled|skipped|todo)[ \t]+(\d+)[ \t]*\r?$/gm,
  )) {
    const name = match[2]!;
    const count = Number(match[3]);
    if (first < 0) {
      first = match.index;
      marker = match[1]!;
    }
    if (counts.has(name) || marker !== match[1] || !Number.isSafeInteger(count)) invalid = true;
    if ((name === 'fail' || name === 'cancelled') && count > 0) failed = true;
    counts.set(name, count);
  }
  if (!counts.has('tests') && !counts.has('pass') && !counts.has('fail') && !failed) return;
  const tests = counts.get('tests');
  const pass = counts.get('pass');
  const fail = counts.get('fail');
  const skipped = (counts.get('skipped') ?? 0) + (counts.get('todo') ?? 0);
  const someSkipped = skipped > 0;
  const cases = { passed: new Set<string>(), failed: new Set<string>() };
  const names = new Set<string>();
  const selected = directTestCommand(command, projectRoot);
  const isNode = /^node(?:\.exe)?\s+--test(?:\s|$)/.test(command.trim());
  const filtered = /(?:^|\s)--test-(?:name|skip)-pattern(?:=|\s)/.test(command);
  let wrappers = 0;
  // A package script, glob or default test search can run a different file
  // with the same case name on the next invocation.
  let identifiable = !counts.get('suites') && Boolean(selected.singleNodeFile);
  let skippedCases = 0;

  // Stop at the footer. Spec repeats each failing test in its diagnostics.
  // Deliberately avoid correlating nested and duplicate names across runs.
  for (const line of plain.slice(0, first).split(/\r?\n/)) {
    const tap = marker === '#' && /^(\s*)(not ok|ok) \d+ - (.+)$/.exec(line);
    const spec = marker === 'ℹ' && /^(\s*)(✔|✖|﹣|✓|✘) (.+) \([\d.]+ms\)(.*)$/.exec(line);
    const row = tap || spec;
    if (!row) continue;
    const name = tap ? row[3]!.replace(/ # (?:SKIP|TODO)\b.*$/i, '') : row[3]!;
    const skip = tap ? name !== row[3] : row[2] === '﹣' || Boolean(row[4]);
    const bad = /^(?:not ok|✖|✘)$/.test(row[2]!);
    if (bad && !skip) failed = true;
    const file = name.replace(/\\+/g, '/').replace(/^\.\//, '');
    const wrapper = isNode && !row[1] && selected.selects(file);
    if (wrapper && !bad && !skip) wrappers++;
    if (wrapper || row[1] || names.has(name) || names.size >= MAX_CASES || name.length > MAX_NAME)
      identifiable = false;
    if (!identifiable) continue;
    names.add(name);
    if (skip) skippedCases++;
    else (bad ? cases.failed : cases.passed).add(name);
  }

  if (
    invalid ||
    tests === undefined ||
    pass === undefined ||
    fail === undefined ||
    tests !== pass + fail + skipped + (counts.get('cancelled') ?? 0)
  )
    return { outcome: failed ? 'failed' : 'unknown', someSkipped };
  const complete =
    identifiable &&
    names.size === tests &&
    skippedCases === skipped &&
    cases.passed.size === pass &&
    cases.failed.size === fail;
  const outcome = failed
    ? 'failed'
    : pass === 0 || (filtered && wrappers === pass)
      ? 'zero_tests'
      : wrappers
        ? 'unknown'
        : 'passed';
  return { outcome, someSkipped, ...(complete ? { cases } : {}) };
}
