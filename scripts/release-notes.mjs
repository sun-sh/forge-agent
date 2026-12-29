#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function releaseNotes(changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n');
  const prefix = '## ' + version + ' — ';
  const headings = lines.flatMap((line, index) => line.startsWith(prefix) ? [index] : []);
  if (headings.length !== 1) throw new Error('Expected one dated changelog section for ' + version);
  const start = headings[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lines[start].slice(prefix.length))) {
    throw new Error('Expected a YYYY-MM-DD changelog date for ' + version);
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const notes = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  if (!notes) throw new Error('Empty changelog section for ' + version);
  return notes;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  if (process.argv[2] && process.argv[2] !== 'v' + version) {
    throw new Error('Release tag does not match package version ' + version);
  }
  const notes = releaseNotes(await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), version);
  const repository = 'https://github.com/sun-sh/forge-agent';
  process.stdout.write([
    '## 安装 / Installation',
    '',
    'Download `forge-agent-' + version + '.tgz` and its SHA-256 file below. ' +
      'See the [中文安装说明](' + repository + '/blob/v' + version + '/README.md#快速启动) or ' +
      '[English installation guide](' + repository + '/blob/v' + version + '/README.en.md#start-locally).',
    '',
    'The release workflow tests the package on Windows and Ubuntu with Node.js 24. ' +
      'The browser checks use a scripted model. They exercise Forge and Pi end to end without measuring model quality.',
    '',
    '## Changes',
    '',
    notes.replaceAll('](docs/', '](' + repository + '/blob/v' + version + '/docs/'),
    '',
    '[Full changelog](' + repository + '/blob/v' + version + '/CHANGELOG.md)',
    '',
  ].join('\n'));
}
