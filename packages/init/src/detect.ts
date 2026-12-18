// Looks at a JS/TS repo and works out what `traceloop init` needs to know: the
// package manager, the test runner, where the source lives and the GitHub repo.
// Pure apart from the reader it is given, so tests can feed it fake repos.

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';
export type TestRunner = 'vitest' | 'jest' | 'node' | 'unknown';

export interface RepoReader {
  /** File text, or undefined when the file does not exist. */
  read(path: string): string | undefined;
  exists(path: string): boolean;
}

export interface ProjectInfo {
  packageManager: PackageManager;
  hasLockfile: boolean;
  /** `yarn install --immutable` (berry) or `--frozen-lockfile` (classic). */
  yarnBerry: boolean;
  runner: TestRunner;
  typescript: boolean;
  /** Stryker `mutate` globs; empty means Stryker's own defaults. */
  mutate: string[];
  /** `node-version-file` when the repo pins Node, else a version for `node-version`. */
  node: { file: string } | { version: string };
  repo?: { owner: string; name: string };
  defaultBranch: string;
  hasPackageJson: boolean;
  /** devDependencies the generated workflow needs and the repo lacks. */
  missingDevDeps: string[];
}

interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: { node?: string };
  packageManager?: string;
}

/** owner/name from an origin URL: https, ssh or git@ form. */
export function parseGitHubRemote(url: string | undefined): { owner: string; name: string } | undefined {
  if (!url) return undefined;
  const m = url.trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? { owner: m[1]!, name: m[2]! } : undefined;
}

export function detectProject(reader: RepoReader, git: { remote?: string; defaultBranch?: string } = {}): ProjectInfo {
  const pkgText = reader.read('package.json');
  let pkg: PackageJson = {};
  if (pkgText !== undefined) {
    try {
      pkg = JSON.parse(pkgText) as PackageJson;
    } catch {
      throw new Error('package.json is not valid JSON');
    }
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const has = (name: string) => name in deps;

  let packageManager: PackageManager = 'npm';
  let hasLockfile = reader.exists('package-lock.json') || reader.exists('npm-shrinkwrap.json');
  if (reader.exists('pnpm-lock.yaml')) [packageManager, hasLockfile] = ['pnpm', true];
  else if (reader.exists('yarn.lock')) [packageManager, hasLockfile] = ['yarn', true];
  else if (reader.exists('bun.lock') || reader.exists('bun.lockb')) [packageManager, hasLockfile] = ['bun', true];
  else if (!hasLockfile && pkg.packageManager) {
    const named = pkg.packageManager.split('@')[0];
    if (named === 'pnpm' || named === 'yarn' || named === 'bun') packageManager = named;
  }
  const yarnBerry = packageManager === 'yarn' && (reader.exists('.yarnrc.yml') || /^yarn@[2-9]/.test(pkg.packageManager ?? ''));

  const testScript = pkg.scripts?.test ?? '';
  let runner: TestRunner = 'unknown';
  if (has('vitest') || /\bvitest\b/.test(testScript)) runner = 'vitest';
  else if (has('jest') || /\bjest\b/.test(testScript)) runner = 'jest';
  else if (/\bnode\b.*--test\b/.test(testScript)) runner = 'node';

  const typescript = reader.exists('tsconfig.json') || has('typescript');

  const ext = typescript ? '{ts,tsx,js,jsx,mts}' : '{js,jsx,mjs,cjs}';
  let mutate: string[] = [];
  for (const dir of ['src', 'lib', 'app']) {
    if (reader.exists(dir)) {
      mutate = [`${dir}/**/*.${ext}`, `!${dir}/**/*.{test,spec}.*`, `!${dir}/**/__tests__/**`, `!${dir}/**/*.d.ts`];
      break;
    }
  }

  let node: ProjectInfo['node'] = { version: '22' };
  if (reader.exists('.nvmrc')) node = { file: '.nvmrc' };
  else if (reader.exists('.node-version')) node = { file: '.node-version' };
  else {
    const majors = (pkg.engines?.node ?? '').match(/\d+/g)?.map(Number) ?? [];
    if (majors.length > 0 && Math.max(...majors) > 22) node = { version: String(Math.max(...majors)) };
  }

  const missingDevDeps: string[] = [];
  if (runner === 'jest' && !has('jest-junit')) missingDevDeps.push('jest-junit');
  if (runner === 'vitest' || runner === 'jest') {
    if (!has('@stryker-mutator/core')) missingDevDeps.push('@stryker-mutator/core');
    const plugin = `@stryker-mutator/${runner}-runner`;
    if (!has(plugin)) missingDevDeps.push(plugin);
  }

  const repo = parseGitHubRemote(git.remote);
  return {
    packageManager,
    hasLockfile,
    yarnBerry,
    runner,
    typescript,
    mutate,
    node,
    ...(repo ? { repo } : {}),
    defaultBranch: git.defaultBranch || 'main',
    hasPackageJson: pkgText !== undefined,
    missingDevDeps,
  };
}

/** Whether Stryker mutation evidence can be set up for this runner. */
export function supportsMutation(info: ProjectInfo): boolean {
  return info.runner === 'vitest' || info.runner === 'jest';
}
