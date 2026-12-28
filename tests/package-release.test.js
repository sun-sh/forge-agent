import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { packageDocument, packageDocs, sourceTree } from '../scripts/package-docs.mjs';

describe('documentation in the release tarball', () => {
  const commit = 'a'.repeat(40);
  const tree = { root: process.cwd(), commit, files: new Set(['src/config.ts']) };
  const packed = new Set(['docs/read.md', 'docs/usage.md', 'docs/assets/image.png']);
  const prepare = (text) => packageDocument('docs/read.md', text, packed, tree);
  const source = '[config](../src/config.ts#L8)';

  it('pins each repository link while keeping local files, anchors, URLs and code verbatim', () => {
    const rest = [
      '[manual](usage.md#setup) ![UI](assets/image.png) <img src="assets/image.png">',
      '[jump](#here) [external](https://example.org/) [cdn](//example.org/test)',
      '`[example](../src/config.ts)`',
      '```md\n[example](../tests/missing.ts)\n```',
    ].join('\n\n');
    const result = prepare(source + ' ' + source + '\n\n' + rest);
    const pinned = '[config](https://github.com/sun-sh/forge-agent/blob/' + commit + '/src/config.ts#L8)';
    expect(result).toEqual({ text: pinned + ' ' + pinned + '\n\n' + rest, local: 3, externalized: 2 });
    expect(packageDocument('docs/read.md', result.text, packed).text).toBe(result.text);
  });

  it.each([
    '[typo](../scripts/misspelled.mjs)', '[outside](../../src/config.ts)',
    '[missing](usage.en.md)', '[untracked](../src/pi-cli.ts)',
    '![missing](assets/missing.png)', '<img src="assets/missing.png">',
    '![source](../src/config.ts)',
  ])('fails on a missing asset or unconfirmed source target in %s', (markdown) => {
    expect(() => prepare(markdown)).toThrow(/Broken package link in docs\/read.md/);
  });

  it('never replaces a code sample with the same raw text as a link', () => {
    expect(() => prepare(source + ' `' + source + '`')).toThrow(/Ambiguous/);
  });

  it('checks the final archive independently and handles a source copy without .git', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'forge-docs-'));
    try {
      const input = '[config](src/config.ts)';
      const path = join(directory, 'README.md');
      await writeFile(path, input);
      await expect(packageDocs(directory, ['README.md'])).rejects.toThrow(/Broken package link/);
      expect(await readFile(path, 'utf8')).toBe(input);
      const archive = sourceTree(directory);
      expect(archive.commit).toBeUndefined();
      await packageDocs(directory, ['README.md'], { ...archive, root: process.cwd() });
      expect(await readFile(path, 'utf8')).toBe('config (`src/config.ts`)');
      expect(await packageDocs(directory, ['README.md'])).toEqual({ docs: 1, local: 0, externalized: 0 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('Web suite report', () => {
  it.each(['web-ui-smoke', 'release'])('sets up Chinese fonts before the %s browser check', async (name) => {
    const workflow = YAML.parse(await readFile('.github/workflows/' + name + '.yml', 'utf8'));
    const { steps } = workflow.jobs[name === 'release' ? 'package' : 'browser-smoke'];
    const install = steps.findIndex((step) => step.run?.includes('fonts-noto-cjk'));
    const browser = steps.findIndex((step) => step.run?.includes('npm run test:web'));
    expect(install).toBeGreaterThanOrEqual(0);
    expect(install).toBeLessThan(browser);
    expect(steps[install].if).toBe(steps[browser].if);
    expect(steps[install]['continue-on-error']).toBeUndefined();
  });

  it.each([
    ['build', 'build', 'build failed'],
    ['workspace', 'workspace', 'workspace failed'],
    ['delivery', 'delivery', 'delivery failed'],
    ['missing', 'delivery', 'Missing passing report for delivery'],
    ['empty', 'workspace', 'No checks for workspace'],
    ['no images', 'delivery', 'No screenshots for delivery'],
    ['complete', 'complete', ''],
  ])('requires both current browser processes and reports (%s)', async (outcome, stage, error) => {
    const cwd = await mkdtemp(join(tmpdir(), 'forge-web-report-'));
    const output = join(cwd, '.forge-agent', 'web-audit');
    const report = (name) => ({
      passed: true, checks: [name], screenshots: [name + '-screen'],
    });
    try {
      await mkdir(output, { recursive: true });
      await mkdir(join(cwd, 'scripts'));
      for (const name of ['result', 'workspace', 'delivery']) {
        await writeFile(join(output, name + '.json'), JSON.stringify(report('stale')));
      }
      // Execute the real entry point with short-lived fixtures. A subprocess
      // may write a passing report and still fail during its cleanup.
      for (const [name, script] of [
        ['build', 'build.mjs'], ['workspace', 'check-web-ui.mjs'], ['delivery', 'check-delivery-ui.mjs'],
      ]) {
        const data = report(name);
        if (outcome === 'empty' && name === 'workspace') data.checks = [];
        if (outcome === 'no images' && name === 'delivery') data.screenshots = [];
        const write = name !== 'build' && !(outcome === 'missing' && name === 'delivery');
        await writeFile(join(cwd, 'scripts', script), [
          "import { writeFileSync } from 'node:fs';",
          write ? `writeFileSync('.forge-agent/web-audit/${name}.json', JSON.stringify(${JSON.stringify(data)}));` : '',
          outcome === name ? `throw new Error('${name} failed');` : '',
        ].join('\n'));
      }
      const run = spawnSync(process.execPath, [resolve('scripts/check-web-suite.mjs')], {
        cwd, encoding: 'utf8', windowsHide: true,
      });
      const result = JSON.parse(await readFile(join(output, 'result.json'), 'utf8'));
      expect(run.status, run.stderr).toBe(error ? 1 : 0);
      if (error) expect(run.stderr).toContain(error);
      const completed = stage === 'complete' ? ['workspace', 'delivery'] : stage === 'delivery' ? ['workspace'] : [];
      expect(result).toEqual({
        passed: !error, stage, checks: completed, screenshots: completed.map((name) => name + '-screen'),
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe('release workflow', () => {
  it('checks Direct, the Web client and clean installs on the release commit before publication', async () => {
    const workflow = YAML.parse(await readFile('.github/workflows/release.yml', 'utf8'));
    const build = workflow.jobs.package;
    const publish = workflow.jobs['publish-release'];
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.on.push.tags).toEqual(['v*']);
    expect(build.strategy.matrix.os).toEqual(['ubuntu-latest', 'windows-latest']);
    expect(build.steps[0].uses).toMatch(/^actions\/checkout@/);
    expect(build.steps[0].with?.ref).toBeUndefined();
    const steps = build.steps;
    const check = steps.findIndex((step) => step.run === 'npm run check');
    const direct = steps.findIndex((step) => step.run === 'npm run test:direct');
    const web = steps.findIndex((step) => step.run?.includes('npm run test:web'));
    const install = steps.findIndex((step) => step.run === 'npm run pack:check -- --install');
    const upload = steps.findIndex((step) => step.uses?.startsWith('actions/upload-artifact@'));
    expect(check).toBeGreaterThan(0);
    for (const i of [direct, web]) {
      expect(i).toBeGreaterThan(check);
      expect(i).toBeLessThan(install);
    }
    expect(install).toBeLessThan(upload);
    expect(steps[direct].if).toBeUndefined();
    expect(steps[web].if).toBe("runner.os == 'Linux'");
    expect(steps[web].run).toContain('result.json');
    expect(steps[web].run).toContain('.passed !== true');
    expect(steps[web].run).toContain(".stage !== 'complete'");
    expect(steps.some((step) => step['continue-on-error'])).toBe(false);
    expect(publish.needs).toBe('package');
    expect(publish.if).toBe("startsWith(github.ref, 'refs/tags/')");
    expect(steps.some((step) => step.if === publish.if && step.run?.includes('GITHUB_REF_NAME'))).toBe(true);
  });
});
