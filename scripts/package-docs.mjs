import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { marked } from 'marked';

// No remote or network access. A source archive may have no Git metadata.
// In that case display the path as text instead of guessing a branch or tag.
export function sourceTree(root) {
  if (!existsSync(join(root, '.git'))) return { root };
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const commit = git('rev-parse', '--verify', 'HEAD').trim();
  const files = new Set(git('ls-tree', '-r', '--name-only', '-z', commit).split('\0'));
  return { root, commit, files };
}

export function packageDocument(file, text, packed, tree) {
  const edits = new Map();
  let local = 0, externalized = 0;
  function link(href, token) {
    if (/^(?:[a-z][\w+.-]*:|\/\/|#|\?|$)/i.test(href)) return;
    const path = href.split(/[?#]/, 1)[0];
    const target = posix.join(posix.dirname(file), decodeURIComponent(path)).replace(/\/$/, '');
    if (packed.has(target)) {
      local++;
      return;
    }
    // Missing docs, screenshots, or unknown paths must fail the build. Only
    // inline source links may leave the package, never images or examples.
    if (!tree || token.type !== 'link' || !/^(?:src|tests|scripts|evals|\.github\/workflows)\//.test(target)
      || target.includes('\\') || !existsSync(join(tree.root, target)) || (tree.files && !tree.files.has(target))) {
      throw new Error('Broken package link in ' + file + ': ' + href);
    }
    const suffix = href.slice(path.length);
    const raw = token.raw;
    if (!raw.endsWith('](' + href + ')')) throw new Error('Expected inline repository link in ' + file + ': ' + raw);
    const replacement = tree.commit
      ? raw.slice(0, -href.length - 1) + 'https://github.com/sun-sh/forge-agent/blob/' + tree.commit + '/'
        + target.split('/').map(encodeURIComponent).join('/') + suffix + ')'
      : token.text + ' (`' + target + suffix + '`)';
    edits.set(raw, { replacement, count: (edits.get(raw)?.count ?? 0) + 1 });
    externalized++;
  }

  marked.walkTokens(marked.lexer(text), (token) => {
    if (token.type === 'link' || token.type === 'image') link(token.href, token);
    if (token.type === 'html') {
      for (const match of token.raw.matchAll(/<img\b[^>]*?\bsrc\s*=\s*(['"])(.*?)\1/gi)) link(match[2], token);
    }
  });
  for (const [raw, { replacement, count }] of edits) {
    const parts = text.split(raw);
    // Marked does not expose source offsets. Never change a code sample
    // containing the same Markdown as a real link.
    if (parts.length !== count + 1) throw new Error('Ambiguous repository link in ' + file + ': ' + raw);
    text = parts.join(replacement);
  }
  return { text, local, externalized };
}

// Pass a tree only when preparing the temporary package copy. With no tree
// the final tarball is read-only and every relative target must be present.
export async function packageDocs(directory, paths, tree) {
  const packed = new Set(paths);
  for (const file of paths) packed.add(posix.dirname(file));
  const docs = paths.filter((file) => file.endsWith('.md'));
  let local = 0, externalized = 0;
  for (const file of docs) {
    const path = join(directory, file);
    const result = packageDocument(file, await readFile(path, 'utf8'), packed, tree);
    if (result.externalized) await writeFile(path, result.text);
    local += result.local;
    externalized += result.externalized;
  }
  return { docs: docs.length, local, externalized };
}
