// One spelling for every path TraceLoop compares. Stryker, JUnit reporters and
// git all name the same file differently, more so on Windows:
//   C:\Users\me\repo\src\login.ts   ./src/login.ts   src\login.ts
//   /tmp/repo/.stryker-tmp/sandbox-123/src/login.ts   file:///C:/Users/me/repo/src/login.ts
// All of these become src/login.ts.

const SANDBOX = /(^|\/)\.stryker-tmp\/sandbox[-_][^/]+\//i;
const ABSOLUTE = /^(\/|[A-Za-z]:\/|\/\/)/;

export function isAbsolutePath(path: string): boolean {
  return ABSOLUTE.test(path.replace(/\\/g, '/'));
}

/** Forward slashes, no ./ or file://, no Stryker sandbox prefix, relative to `root` when it is inside it. */
export function canonicalPath(path: string, root?: string): string {
  let p = path.trim().replace(/^file:\/\//i, '').replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1); // file:///C:/repo → C:/repo
  // A sandbox copy of the repo: everything up to and including the sandbox folder is the root.
  const sandbox = SANDBOX.exec(p);
  if (sandbox) p = p.slice(sandbox.index + sandbox[0].length);
  if (root) {
    const r = root.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/$/, '');
    // Windows paths compare without case (C:/Repo and c:/repo are one folder).
    const windows = /^[A-Za-z]:\//.test(r) || /^[A-Za-z]:\//.test(p);
    const starts = windows ? p.toLowerCase().startsWith(`${r.toLowerCase()}/`) : p.startsWith(`${r}/`);
    if (starts) p = p.slice(r.length + 1);
  }
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

/**
 * When `full` is an absolute (or longer) spelling of the repo path `rel`, the
 * part before it is the repo root as that tool saw it.
 */
export function rootFrom(full: string, rel: string): string | undefined {
  const f = canonicalPath(full);
  const r = canonicalPath(rel);
  if (f === r || r === '') return undefined;
  const windows = /^[A-Za-z]:\//.test(f);
  const hit = windows ? f.toLowerCase().endsWith(`/${r.toLowerCase()}`) : f.endsWith(`/${r}`);
  return hit ? f.slice(0, f.length - r.length - 1) : undefined;
}
