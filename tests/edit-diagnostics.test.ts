import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diagnoseEditedFile } from '../src/verification/edit-diagnostics.js';

describe('diagnoseEditedFile (zero-side-effect edit-time diagnostics)', () => {
  it('detects invalid JSON and passes valid JSON instantly', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-edit-diag-'));
    try {
      await writeFile(join(root, 'good.json'), '{"a": 1}\n');
      await writeFile(join(root, 'bad.json'), '{"a": }\n');

      expect(await diagnoseEditedFile(root, 'good.json')).toEqual({ ok: true, kind: 'json' });
      const bad = await diagnoseEditedFile(root, 'bad.json');
      expect(bad.ok).toBe(false);
      expect(bad.kind).toBe('json');
      expect(bad.message).toBeTruthy();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('detects invalid YAML and passes valid YAML', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-edit-diag-'));
    try {
      await writeFile(join(root, 'good.yaml'), 'name: forge\ncount: 2\n');
      await writeFile(join(root, 'bad.yaml'), 'name: [unclosed\n');

      expect(await diagnoseEditedFile(root, 'good.yaml')).toEqual({ ok: true, kind: 'yaml' });
      const bad = await diagnoseEditedFile(root, 'bad.yaml');
      expect(bad.ok).toBe(false);
      expect(bad.kind).toBe('yaml');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('detects invalid JavaScript with node --check and passes valid JS', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-edit-diag-'));
    try {
      await writeFile(join(root, 'good.mjs'), 'export const add = (a, b) => a + b;\n');
      await writeFile(join(root, 'bad.mjs'), 'export const broken = (a, b => a + b;\n');

      expect(await diagnoseEditedFile(root, 'good.mjs')).toEqual({ ok: true, kind: 'javascript' });
      const bad = await diagnoseEditedFile(root, 'bad.mjs');
      expect(bad.ok).toBe(false);
      expect(bad.kind).toBe('javascript');
      expect(bad.message).toContain('SyntaxError');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('checks Python via ast.parse without creating __pycache__ side effects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-edit-diag-'));
    try {
      await writeFile(join(root, 'good.py'), 'def add(a, b):\n    return a + b\n');
      await writeFile(join(root, 'bad.py'), 'def broken(:\n    pass\n');

      const good = await diagnoseEditedFile(root, 'good.py');
      expect(good.ok).toBe(true);
      expect(existsSync(join(root, '__pycache__'))).toBe(false);

      const bad = await diagnoseEditedFile(root, 'bad.py');
      if (!bad.skipped) {
        expect(bad.ok).toBe(false);
        expect(bad.kind).toBe('python');
        expect(bad.message).toContain('SyntaxError');
      }
      expect(existsSync(join(root, '__pycache__'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores paths escaping the project root and unsupported extensions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'forge-edit-diag-'));
    try {
      expect(await diagnoseEditedFile(root, '../outside.json')).toEqual({ ok: true, skipped: true });
      await writeFile(join(root, 'notes.md'), '# hello');
      expect(await diagnoseEditedFile(root, 'notes.md')).toEqual({ ok: true, skipped: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
