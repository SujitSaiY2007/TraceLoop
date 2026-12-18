// File-system side of `traceloop init` and `traceloop new`.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { detectProject, type ProjectInfo } from './detect.js';
import { planInit, type InitOptions, type Plan } from './plan.js';
import { starterProject } from './template.js';

export interface RunOptions extends InitOptions {
  force: boolean;
  dryRun: boolean;
  install: boolean;
}

export interface RunResult {
  info: ProjectInfo;
  plan: Plan;
  written: string[];
  skipped: string[];
  installed: boolean | undefined;
}

type Log = (line: string) => void;

function git(args: string[], cwd: string): string | undefined {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function gitInfo(dir: string): { remote?: string; defaultBranch?: string } {
  const remote = git(['remote', 'get-url', 'origin'], dir);
  let defaultBranch = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], dir)?.replace(/^origin\//, '');
  if (!defaultBranch) {
    const current = git(['branch', '--show-current'], dir);
    if (current === 'master') defaultBranch = current;
  }
  return { ...(remote ? { remote } : {}), ...(defaultBranch ? { defaultBranch } : {}) };
}

function diskReader(dir: string) {
  return {
    read: (p: string) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), 'utf8') : undefined),
    exists: (p: string) => existsSync(join(dir, p)),
  };
}

/** Files that hold the user's own work: never overwritten, even with --force. */
const NEVER_OVERWRITE = new Set(['requirements.md']);

function writeFiles(dir: string, files: { path: string; content: string }[], opts: { force: boolean; dryRun: boolean }) {
  const written: string[] = [];
  const skipped: string[] = [];
  const hasStryker = existsSync(dir) && readdirSync(dir).some((f) => /^stryker\.conf(ig)?\./.test(f));
  for (const file of files) {
    const target = join(dir, file.path);
    const exists = existsSync(target) || (file.path === 'stryker.config.json' && hasStryker);
    if (exists && (!opts.force || NEVER_OVERWRITE.has(file.path))) {
      skipped.push(file.path);
      continue;
    }
    if (!opts.dryRun) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    written.push(file.path);
  }
  return { written, skipped };
}

function appendGitignore(dir: string, lines: string[], dryRun: boolean): string[] {
  const path = join(dir, '.gitignore');
  const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim().replace(/^\//, '')));
  const missing = lines.filter((l) => !have.has(l) && !have.has(l.replace(/\/$/, '')));
  if (missing.length > 0 && !dryRun) {
    const sep = current === '' || current.endsWith('\n') ? '' : '\n';
    writeFileSync(path, `${current}${sep}# TraceLoop\n${missing.join('\n')}\n`);
  }
  return missing;
}

function runShell(command: string, cwd: string): boolean {
  return spawnSync(command, { cwd, stdio: 'inherit', shell: true }).status === 0;
}

function projectName(dir: string, info: ProjectInfo): string {
  try {
    const name = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string }).name;
    if (name) return name;
  } catch {
    /* no package.json */
  }
  return info.repo?.name ?? basename(dir);
}

export function runInit(dirArg: string, opts: RunOptions, log: Log = console.log): RunResult {
  const dir = resolve(dirArg);
  const info = detectProject(diskReader(dir), gitInfo(dir));
  const plan = planInit(info, opts, projectName(dir, info));
  const { written, skipped } = writeFiles(dir, plan.files, opts);
  const ignored = appendGitignore(dir, plan.gitignore, opts.dryRun);

  const verb = opts.dryRun ? 'would write' : 'wrote';
  log(`TraceLoop init (${info.runner === 'unknown' ? 'no test runner found' : info.runner}, ${info.packageManager}${info.typescript ? ', TypeScript' : ''})`);
  for (const f of written) log(`  ${verb}   ${f}`);
  for (const f of skipped) log(`  kept    ${f} (already there${NEVER_OVERWRITE.has(f) ? '' : '; --force replaces it'})`);
  if (ignored.length > 0) log(`  ${opts.dryRun ? 'would add' : 'added'}   ${ignored.join(', ')} to .gitignore`);

  let installed: boolean | undefined;
  if (plan.install) {
    if (opts.install && !opts.dryRun) {
      log(`  running ${plan.install}`);
      installed = runShell(plan.install, dir);
      if (!installed) log(`  ! install failed. Run it yourself: ${plan.install}`);
    } else {
      log(`  next: ${plan.install}`);
    }
  }
  for (const w of plan.warnings) log(`  ! ${w}`);

  if (!opts.dryRun) {
    log('');
    log('Next steps:');
    log('  1. Put a criterion ID in each test name, e.g. test(\'REQ-1.1 ...\'), and fill in requirements.md.');
    log('  2. git add -A && git commit -m "Add TraceLoop" && git push');
    if (opts.dashboard) {
      const pages = info.repo ? `gh api -X POST repos/${info.repo.owner}/${info.repo.name}/pages -f build_type=workflow` : '';
      log(`  3. Turn on the dashboard once: Settings > Pages > Source: GitHub Actions${pages ? `\n     (or: ${pages})` : ''}.`);
      if (plan.dashboardUrl) log(`     Promise Map: ${plan.dashboardUrl}`);
    }
    log(`  ${opts.dashboard ? 4 : 3}. Optional AI explainer: add a free Gemini key (aistudio.google.com) as the repo secret GEMINI_API_KEY.`);
  }
  return { info, plan, written, skipped, installed };
}

export function runNew(dirArg: string, opts: RunOptions, log: Log = console.log): RunResult {
  const dir = resolve(dirArg);
  if (existsSync(dir) && readdirSync(dir).some((f) => f !== '.git')) {
    throw new Error(`${dirArg} is not empty. Use \`traceloop init\` inside an existing project instead.`);
  }
  const name = basename(dir).toLowerCase().replace(/[^a-z0-9-_.]/g, '-');
  if (!opts.dryRun) {
    mkdirSync(dir, { recursive: true });
    writeFiles(dir, starterProject(name), { force: false, dryRun: false });
    if (!existsSync(join(dir, '.git'))) git(['init', '-q', '-b', 'main'], dir);
    log(`Created ${name} in ${dir}`);
    if (opts.install) {
      log('  running npm install');
      if (!runShell('npm install --no-audit --no-fund', dir)) log('  ! npm install failed. Run it yourself before pushing.');
    }
  }
  return runInit(dir, { ...opts, install: false }, log);
}
