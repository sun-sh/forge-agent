import { isAbsolute, relative } from 'node:path';

/**
 * Match explicit runner arguments only. Package scripts, compound shell commands
 * and runner defaults cannot establish which tests were selected. The key stays
 * private to this evaluation and preserves case, filters and unknown arguments.
 */
export function directTestCommand(command: string, projectRoot?: string) {
  const raw = command.trim();
  const opaque = {
    key: raw,
    recognized: false,
    multiple: false,
    filtered: false,
    singleNodeFile: undefined,
    wholeNodeFile: undefined,
    selects: (_file: string) => false,
  };
  if (/[;&|<>#$\x60\r\n]/.test(raw)) return opaque;
  const invocation = raw.match(
    /^(node(?:\.exe)?\s+--test|(?:npx\s+)?(?:vitest(?:\s+run)?|jest|mocha)|(?:python3?(?:\.\d+)?\s+-m\s+)?(?:pytest|py\.test|unittest)|(?:python3?\s+)?(?:\.\/)?(?:tests\/runtests\.py|manage\.py\s+test)|go\s+test)(?=\s|$)/,
  );
  if (!invocation) return opaque;
  const runner = invocation[1]!.replace(/\s+/g, ' ');
  const args = raw.slice(invocation[0].length).trim();
  const tokens = args.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? [];
  if (tokens.join(' ') !== args.replace(/\s+/g, ' ')) return opaque;
  const pytest = /(?:pytest|py\.test)$/.test(runner);
  const django = /(?:runtests\.py|manage\.py test)$/.test(runner);
  const unittest = runner.endsWith('unittest');
  const kept = [runner];
  const targets = new Set<string>();
  let positional = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!positional && token === '--') {
      positional = true;
      kept.push(token);
      continue;
    }
    if (!positional && token.startsWith('-')) {
      // Ignore presentation flags only on runners where their meaning is known.
      if (runner.startsWith('node') && /^--test-reporter(?:=|$)/.test(token)) {
        const reporter = token === '--test-reporter' ? tokens[++i] : token.split('=')[1];
        if (!reporter || !/^(?:tap|spec|dot|junit|lcov)$/.test(reporter)) return opaque;
        continue;
      }
      if (pytest && /^(?:-q|--quiet|-v|--verbose|--color=\w+)$/.test(token)) continue;
      kept.push(token);
      // Do not treat a value such as --test-name-pattern price.test.js as a file.
      if (
        !token.includes('=') &&
        !/^(?:-q|-v|--verbose|--quiet|--runInBand|--run|--no-color|--color|--coverage|--bail)$/.test(
          token,
        )
      ) {
        if (tokens[i + 1] && !tokens[i + 1]!.startsWith('-')) kept.push(tokens[++i]!);
      }
      continue;
    }
    const unquoted = token.replace(/^(['"])(.*)\1$/, '$2');
    const separator = pytest ? unquoted.indexOf('::') : -1;
    let target = separator < 0 ? unquoted : unquoted.slice(0, separator);
    if (projectRoot && isAbsolute(target)) target = relative(projectRoot, target);
    target = target.replaceAll('\\', '/').replace(/^\.\//, '');
    targets.add(target);
    // Only literal file operands are safe to normalize. Keep filters (including
    // pytest node IDs), path case, and command argument boundaries intact.
    const fileOperand = /\.(?:[cm]?[jt]sx?|py|go)$/.test(target) && !/[*?\[\]{}]/.test(unquoted);
    kept.push(fileOperand ? target + (separator < 0 ? '' : unquoted.slice(separator)) : token);
  }

  const [file] = targets;
  const singleNodeFile =
    runner.startsWith('node') &&
    targets.size === 1 &&
    file &&
    !/[*?\[\]{}]/.test(file) &&
    /\.[cm]?[jt]sx?$/.test(file)
      ? file
      : undefined;
  return {
    key: JSON.stringify(kept),
    recognized: true,
    multiple: targets.size > 1,
    singleNodeFile,
    // Presentation flags were removed above. Any other flag, filter,
    // glob, compound command or second file makes the scope ambiguous.
    wholeNodeFile: kept.length === 2 ? singleNodeFile : undefined,
    filtered:
      runner.startsWith('node') && /(?:^|\s)--test-(?:name|skip)-pattern(?:=|\s)/.test(args),
    selects(file: string) {
      if (targets.has(file)) return true;
      if ((django || unittest) && file.endsWith('.py')) {
        const base = django ? file.replace(/^tests\//, '') : file;
        const label = base.slice(0, -3).replaceAll('/', '.');
        return [...targets].some((target) => target === label || target.startsWith(label + '.'));
      }
      return (
        runner === 'go test' &&
        file.endsWith('_test.go') &&
        targets.has(file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.')
      );
    },
  };
}
