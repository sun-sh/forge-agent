import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { artifactFromTool, asset, HttpError, isWithin } from '../src/web/http.js';

describe('web http helpers', () => {
  it('checks directory containment with isWithin', () => {
    const parent = resolve('/tmp/forge-root');
    expect(isWithin(parent, parent)).toBe(true);
    expect(isWithin(resolve(parent, 'src/index.ts'), parent)).toBe(true);
    expect(isWithin(resolve(parent, '../outside.ts'), parent)).toBe(false);
    expect(isWithin(resolve('/tmp/forge-root-sibling/a.ts'), parent)).toBe(false);
  });

  it('serves only allowlisted static assets', () => {
    const root = resolve('/tmp/ui');
    expect(asset(root, '/')).toBe(resolve(root, 'index.html'));
    expect(asset(root, '/app.js')).toBe(resolve(root, 'app.js'));
    expect(() => asset(root, '/../package.json')).toThrow(HttpError);
    expect(() => asset(root, '/secret.txt')).toThrow(HttpError);
  });

  it('filters artifactFromTool to safe in-project file edits', () => {
    const project = resolve('/tmp/project');
    expect(artifactFromTool(project, { toolName: 'write', args: { path: 'src/a.ts' } })).toEqual({
      path: 'src/a.ts',
      operation: 'write',
    });
    expect(artifactFromTool(project, { toolName: 'edit', args: { path: 'README.md' } })).toEqual({
      path: 'README.md',
      operation: 'edit',
    });
    expect(
      artifactFromTool(project, { toolName: 'read', args: { path: 'src/a.ts' } }),
    ).toBeUndefined();
    expect(
      artifactFromTool(project, { toolName: 'write', args: { path: '../outside.ts' } }),
    ).toBeUndefined();
    expect(
      artifactFromTool(project, { toolName: 'write', args: { path: '.env.local' } }),
    ).toBeUndefined();
    expect(
      artifactFromTool(project, { toolName: 'write', args: { path: '.git/config' } }),
    ).toBeUndefined();
    expect(
      artifactFromTool(project, { toolName: 'write', args: { path: 'node_modules/pkg/index.js' } }),
    ).toBeUndefined();
  });
});
