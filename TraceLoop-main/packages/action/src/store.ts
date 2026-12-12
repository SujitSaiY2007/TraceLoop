// The report store: JSON files on a data branch that is never merged (ADR 0001).
//
//   <name>/latest.json             newest report on the default branch (the next run's baseline)
//   <name>/reports/<date>-<sha>.json  every run
//   <name>/prs/<number>.json       newest report for each PR
//   <name>/index.json              one line per run, for the dashboard's history
//   <name>/bench.json              latest benchmark, when one is given
//   <name>/ai-cache.json           AI answers keyed by a hash of model + prompt (REQ-3.7)

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Report } from '@traceloop/engine';

export interface HistoryEntry {
  file: string;
  generatedAt: string;
  sha?: string;
  branch?: string;
  pr?: number;
  event?: string;
  kept: number;
  total: number;
  byStatus: Report['summary']['byStatus'];
  gatePassed: boolean;
}

export interface SaveOptions {
  cwd: string;
  dataBranch: string;
  name: string;
  report: Report;
  onDefaultBranch: boolean;
  bench?: unknown;
  /** AI answers keyed by prompt hash; merged into <name>/ai-cache.json. */
  aiCache?: Record<string, unknown>;
  log?: (line: string) => void;
}

function git(cwd: string, args: string[], allowFail = false): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (err) {
    if (allowFail) return '';
    const e = err as { stderr?: string; message: string };
    throw new Error(`git ${args.join(' ')} failed: ${e.stderr ?? e.message}`);
  }
}

export function reportFileName(report: Report): string {
  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  return `${stamp}-${(report.run.sha ?? 'local').slice(0, 7)}.json`;
}

/** Write this run's files into a checkout of the data branch. Pure file work, so it can be tested. */
export function writeReportFiles(dir: string, options: Omit<SaveOptions, 'cwd' | 'dataBranch' | 'log'>): string[] {
  const { name, report } = options;
  const root = join(dir, name);
  const written: string[] = [];
  const put = (rel: string, data: unknown) => {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, `${JSON.stringify(data, null, 2)}\n`);
    written.push(`${name}/${rel}`);
  };
  const file = `reports/${reportFileName(report)}`;
  put(file, report);
  if (options.onDefaultBranch) put('latest.json', report);
  if (report.run.pr !== undefined) put(`prs/${report.run.pr}.json`, report);
  if (options.bench !== undefined) put('bench.json', options.bench);
  if (options.aiCache && Object.keys(options.aiCache).length > 0) {
    const cachePath = join(root, 'ai-cache.json');
    const old = existsSync(cachePath) ? (JSON.parse(readFileSync(cachePath, 'utf8')) as Record<string, unknown>) : {};
    put('ai-cache.json', { ...old, ...options.aiCache });
  }

  const indexPath = join(root, 'index.json');
  const history: HistoryEntry[] = existsSync(indexPath) ? (JSON.parse(readFileSync(indexPath, 'utf8')) as HistoryEntry[]) : [];
  const entry: HistoryEntry = {
    file,
    generatedAt: report.generatedAt,
    kept: report.summary.kept,
    total: report.summary.total,
    byStatus: report.summary.byStatus,
    gatePassed: report.gate.passed,
  };
  if (report.run.sha) entry.sha = report.run.sha;
  if (report.run.branch) entry.branch = report.run.branch;
  if (report.run.pr !== undefined) entry.pr = report.run.pr;
  if (report.run.event) entry.event = report.run.event;
  history.push(entry);
  history.sort((a, b) => a.generatedAt.localeCompare(b.generatedAt));
  put('index.json', history);
  return written;
}

/** Read one file from the data branch without checking it out. */
export function readDataFile(cwd: string, dataBranch: string, path: string): string | undefined {
  git(cwd, ['fetch', '--quiet', '--depth=1', 'origin', `+refs/heads/${dataBranch}:refs/remotes/origin/${dataBranch}`], true);
  const out = git(cwd, ['show', `refs/remotes/origin/${dataBranch}:${path}`], true);
  return out === '' ? undefined : out;
}

/** Commit the run's files to the data branch and push, retrying when another run pushed first. */
export function saveReport(options: SaveOptions): string[] {
  const { cwd, dataBranch } = options;
  const log = options.log ?? (() => {});
  const dir = mkdtempSync(join(tmpdir(), 'traceloop-data-'));
  try {
    for (let attempt = 1; attempt <= 4; attempt++) {
      git(cwd, ['fetch', '--quiet', 'origin', `+refs/heads/${dataBranch}:refs/remotes/origin/${dataBranch}`], true);
      const exists = git(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${dataBranch}`], true) !== '';
      rmSync(dir, { recursive: true, force: true });
      git(cwd, ['worktree', 'prune'], true);
      if (exists) {
        git(cwd, ['worktree', 'add', '--force', '--detach', dir, `refs/remotes/origin/${dataBranch}`]);
      } else {
        git(cwd, ['worktree', 'add', '--force', '--detach', dir]);
        git(dir, ['checkout', '--quiet', '--orphan', `traceloop-new-${Date.now()}`]);
        git(dir, ['rm', '-rf', '--quiet', '.'], true);
        writeFileSync(join(dir, 'README.md'), '# traceloop-data\n\nReports written by the TraceLoop Action. This branch is never merged.\n');
      }
      const written = writeReportFiles(dir, options);
      git(dir, ['add', '-A']);
      git(dir, ['-c', 'user.name=traceloop[bot]', '-c', 'user.email=traceloop@users.noreply.github.com', 'commit', '--quiet', '-m', `TraceLoop report ${options.name} ${options.report.run.sha?.slice(0, 7) ?? ''} (${options.report.summary.kept} of ${options.report.summary.total} kept)`]);
      try {
        git(dir, ['push', '--quiet', 'origin', `HEAD:refs/heads/${dataBranch}`]);
        log(`saved ${written.length} files to ${dataBranch}`);
        return written;
      } catch (err) {
        if (attempt === 4) throw err;
        log(`push to ${dataBranch} was rejected (attempt ${attempt}); pulling and trying again`);
      } finally {
        git(cwd, ['worktree', 'remove', '--force', dir], true);
      }
    }
    return [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
