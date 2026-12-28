import { mkdtemp, mkdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverAffectedTests, discoverTestGroups } from '../src/verification/test-discovery.js';

describe('bounded relative test import discovery', () => {
  let root: string;
  const save = async (path: string, text = '') => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  };
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'forge-test-imports-'));
    await save('src/price.ts');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('finds a differently named test through a static value import without running it', async () => {
    await save('src/tax.ts');
    await save(
      'tests/checkout.test.ts',
      [
        "import {price, type Currency} from '../src/price.js';",
        "import {tax} from '../src/tax';",
        "throw new Error('this file must never be loaded');",
      ].join('\n'),
    );
    await save('packages/other/price.test.ts', '');
    const { groups, incomplete } = await discoverTestGroups(root, ['src/price.ts', 'src/tax.ts']);
    expect(incomplete).toBe(false);
    expect(groups).toHaveLength(2);
    for (const group of groups) {
      expect(group.relation).toBe('imported');
      expect(group.tests).toEqual(['tests/checkout.test.ts']);
    }
    expect(await discoverAffectedTests(root, ['src/price.ts', 'src/tax.ts'])).toEqual([
      'tests/checkout.test.ts',
    ]);
  });

  it('excludes comments, strings, type-only imports, dynamic imports, exports and package names', async () => {
    await save(
      'tests/checkout.test.ts',
      [
        "// import {price} from '../src/price.js';",
        'const example = "import {price} from \'../src/price.js\'";',
        "import type { Price } from '../src/price.js';",
        "import { type Price, type Price2 as Another } from '../src/price.js';",
        "if (false) import('../src/price.js');",
        "export {price} from '../src/price.js';",
        "import {price} from 'src/price.js';",
      ].join('\n'),
    );
    expect(await discoverAffectedTests(root, ['src/price.ts'])).toEqual([]);
  });

  it('prefers a real JS file over a TS alias and leaves ambiguous extensionless paths unresolved', async () => {
    await save('src/price.js');
    await save('tests/checkout.test.ts', "import '../src/price.js';");
    await save('tests/total.test.ts', "import '../src/price';");
    expect(await discoverAffectedTests(root, ['src/price.js'])).toEqual(['tests/checkout.test.ts']);
    expect(await discoverAffectedTests(root, ['src/price.ts'])).toEqual([]);
  });

  it('avoids ignored directories, oversized tests and links', async () => {
    await save('node_modules/pkg/bad.test.ts', "import '../../src/price.js';");
    await save('tests/large.test.ts', "import '../src/price.js';" + ' '.repeat(256 * 1024));
    await save('build/external.test.ts', "import '../src/price.js';");
    await symlink(
      join(root, 'build'),
      join(root, 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const report = await discoverTestGroups(root, ['src/price.ts']);
    expect(report.groups).toEqual([]);
    expect(report.incomplete).toBe(true);
    expect((await stat(join(root, 'build', 'external.test.ts'))).isFile()).toBe(true);
  });

  it('keeps an exact neighbouring pair ahead of fuzzy recommendations in other packages', async () => {
    await save('src/price.test.ts');
    await save('src/format.test.ts');
    await save('packages/cart/price.test.ts');
    expect(await discoverAffectedTests(root, ['src/price.ts'])).toEqual(['src/price.test.ts']);
  });

  it('reports a limited list of filename pairs without treating it as exhaustive', async () => {
    await save('src/price.test.ts');
    await save('src/price.spec.ts');
    const limited = await discoverTestGroups(root, ['src/price.ts'], 1);
    expect(limited.incomplete).toBe(true);
    expect(limited.groups[0]?.tests).toHaveLength(1);
    expect((await discoverTestGroups(root, ['src/price.ts'], 2)).incomplete).toBe(false);
    expect(await discoverAffectedTests(root, ['src/price.ts'], 0)).toEqual([]);
  });
});
