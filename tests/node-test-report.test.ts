import { describe, expect, it } from 'vitest';
import { classifyCommandReceipt } from '../src/task/review-evidence.js';

const target = 'node --test src/price.test.cjs';
const filtered = 'node --test --test-name-pattern=refund src/price.test.cjs';
const tap = '# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0';
const spec = tap.replaceAll('#', 'ℹ');
const read = (command: string, output: string, error = false) =>
  classifyCommandReceipt(command, output, error).outcome;

describe('Node test receipts', () => {
  it.each([
    'ok 1 - reports 2 errors for invalid inputs\n' + tap,
    '# parsed 1 failed payment\nok 1 - logs\n' + tap,
    '✔ reports 2 errors for invalid inputs (1ms)\n' + spec,
    'parsed 1 failed payment\n✔ logs (1.2ms)\n' + spec,
    '✔ no tests found in empty folder (1ms)\n' + spec,
    '    1..0\nok 1 - outer\n' + tap,
  ])('trusts coherent case counts over log and title text in %s', (output) => {
    expect(read(target, output)).toBe('passed');
  });

  it.each([
    'TAP version 13\n1..0\n# Subtest: src/price.test.cjs\nok 1 - src/price.test.cjs\n' + tap,
    'ok 1 - src\\\\price.test.cjs\n' + tap,
    '✔ src\\price.test.cjs (118.2ms)\r\n' + spec.replaceAll('\n', '\r\n'),
  ])('treats a filtered file wrapper as no confirmed cases in %s', (output) => {
    expect(read(filtered, output)).toBe('zero_tests');
  });

  it('separates file-only success from target evidence and allows legitimate suites', () => {
    expect(read(target, 'ok 1 - src/price.test.cjs\n' + tap)).toBe('unknown');
    expect(read(target, '✔ src/price.test.cjs (10ms)\n' + spec)).toBe('unknown');
    expect(read(filtered, '✔ refund total (10ms)\n' + spec)).toBe('passed');
    expect(read(filtered, '1..0\nok 1 - refund total\n' + tap)).toBe('passed');
    expect(
      read(
        target + ' other.test.cjs',
        'ok 1 - src/price.test.cjs\nok 2 - format\n# tests 2\n# pass 2\n# fail 0',
      ),
    ).toBe('unknown');
  });

  it.each([
    tap + '\nCommand exited with code 1',
    tap + '\nCommand exited with code -1',
    '# tests 2\n# pass 1\n# fail 0\n# cancelled 1',
    '# tests 2\n# pass 1\n# fail 1',
    '# tests 1\n# pass 0\n# fail 1\n' + tap,
    'not ok 1 - bad\n' + tap,
  ])('cannot erase failure evidence with a positive count in %s', (output) => {
    expect(read(target, output)).toBe('failed');
  });

  it('keeps tool errors and genuine upstream failures, even with a valid summary', () => {
    expect(read(target, tap, true)).toBe('failed');
    expect(read('pytest | node --test', '1 failed in 0.10s\n' + tap)).toBe('failed');
    expect(read(target, '# tests 0\n# pass 1\n# fail 0')).not.toBe('passed');
    expect(read(target, '# tests 5\n# pass 1\n# fail 0')).not.toBe('passed');
    expect(read(target, '# pass 1')).not.toBe('passed');
    expect(read(target, 'parsed 1 passed payment')).toBe('unknown');
  });

  it('associates case names only with a single explicit Node file', () => {
    const output = 'ok 1 - total\n' + tap;
    for (const command of [target, filtered])
      expect(classifyCommandReceipt(command, output, false).node?.cases?.passed.has('total')).toBe(
        true,
      );
    for (const command of [
      'npm test',
      'node --test',
      'node --test src/*.test.cjs',
      target + ' other.test.cjs',
    ])
      expect(classifyCommandReceipt(command, output, false).node?.cases).toBeUndefined();
  });
});
