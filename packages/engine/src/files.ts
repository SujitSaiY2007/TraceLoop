// Small file helpers for the CLI and the Action. The engine's logic never reads
// files itself; it gets a `readFile` function, so tests can pass sample text.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

export type FileReader = (path: string) => string | undefined;

export function diskReader(root: string): FileReader {
  return (path) => {
    const full = resolve(root, path);
    try {
      return statSync(full).isFile() ? readFileSync(full, 'utf8') : undefined;
    } catch {
      return undefined;
    }
  };
}

function globToRegExp(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '*' && pattern[i + 1] === '*') {
      re += '.*';
      i++;
      if (pattern[i + 1] === '/') i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Expand a comma- or newline-separated list of paths and simple globs (*, **, ?). */
export function expandGlobs(patterns: string, cwd: string): string[] {
  const out = new Set<string>();
  for (const raw of patterns.split(/[,\n]/).map((p) => p.trim()).filter(Boolean)) {
    if (!/[*?]/.test(raw)) {
      if (existsSync(resolve(cwd, raw))) out.add(raw);
      continue;
    }
    const staticPart = raw.split('/').filter((_, i, parts) => !parts.slice(0, i + 1).some((p) => /[*?]/.test(p)));
    const base = staticPart.join('/') || '.';
    const re = globToRegExp(raw.replace(/^\.\//, ''));
    const walk = (dir: string) => {
      let entries: string[];
      try {
        entries = readdirSync(resolve(cwd, dir));
      } catch {
        return;
      }
      for (const name of entries) {
        if (name === 'node_modules' || name === '.git') continue;
        const rel = dir === '.' ? name : join(dir, name).split(sep).join('/');
        const full = resolve(cwd, rel);
        if (statSync(full).isDirectory()) walk(rel);
        else if (re.test(rel)) out.add(rel);
      }
    };
    walk(base);
  }
  return [...out].sort();
}

export function toRepoPath(path: string, root: string): string {
  return relative(root, path).split(sep).join('/');
}
