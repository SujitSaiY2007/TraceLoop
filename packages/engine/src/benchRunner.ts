// Runs every labelled scenario of a trap repo and hands the reports to scoreBench.
// Each scenario runs in its own copy of the trap repo, so nothing is changed in place.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseLabels, scoreBench, type BenchResult, type BenchRuns, type Edit } from './bench.js';
import { runCheck } from './check.js';
import { explainReport, type AskFn } from './explain.js';
import { diskReader } from './files.js';
import { parseUnifiedDiff, type Changes } from './gate.js';
import type { Report } from './types.js';

export interface BenchOptions {
  trapDir: string;
  mutation: boolean;
  /** When given, the AI explainer runs on the baseline (advice only). */
  ask?: AskFn;
  /** Wait between AI calls (free tiers limit requests per minute). */
  minIntervalMs?: number;
  /** Model name, for the answer cache and the report. */
  model?: string;
  log?: (line: string) => void;
}

export function findNodeModules(from: string): string {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'node_modules', 'vitest', 'package.json'))) return join(dir, 'node_modules');
    const up = dirname(dir);
    if (up === dir) throw new Error(`no node_modules with vitest found above ${from}`);
    dir = up;
  }
}

const BIN_PACKAGES: Record<string, string> = { vitest: 'vitest', stryker: '@stryker-mutator/core' };

/**
 * The command that runs a tool from node_modules on every OS: node plus the
 * package's own bin script. node_modules/.bin/vitest is a shell script that
 * Windows cannot run without a shell (it needs vitest.cmd), so it is not used.
 */
export function toolCommand(nodeModules: string, name: string): { command: string; args: string[] } {
  const pkgDir = join(nodeModules, ...(BIN_PACKAGES[name] ?? name).split('/'));
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { bin?: string | Record<string, string> };
  const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[name];
  if (!rel) throw new Error(`${BIN_PACKAGES[name] ?? name} has no "${name}" bin script`);
  return { command: process.execPath, args: [join(pkgDir, rel)] };
}

/** Run a node_modules tool; throws with its output when it cannot start at all. */
export function runTool(nodeModules: string, name: string, args: string[], cwd: string, mustSucceed = false): { status: number | null; output: string } {
  const { command, args: pre } = toolCommand(nodeModules, name);
  const r = spawnSync(command, [...pre, ...args], { cwd, encoding: 'utf8', env: { ...process.env, CI: '1' }, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${name} could not start in ${cwd}: ${r.error.message}`);
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (mustSucceed && r.status !== 0) throw new Error(`${name} ${args.join(' ')} failed (exit ${r.status}) in ${cwd}:\n${output.slice(-2000)}`);
  return { status: r.status, output };
}

/**
 * A short scratch folder. Windows paths over 260 characters break Stryker's
 * sandbox copies, so the prefix is short and TRACELOOP_TMP can move it (for example to C:\\tl).
 */
export function scratchDir(prefix: string): string {
  const base = process.env.TRACELOOP_TMP || tmpdir();
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

/** Share node_modules with a copy of the repo. A junction on Windows needs no admin rights or Developer Mode. */
export function linkNodeModules(nodeModules: string, dest: string): void {
  const link = join(dest, 'node_modules');
  try {
    symlinkSync(nodeModules, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (err) {
    throw new Error(`could not link ${nodeModules} into ${dest} (${(err as Error).message}). Set TRACELOOP_TMP to a folder on the same drive as the repo.`);
  }
}

/** rm that survives Windows briefly holding files open. */
export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

export function applyEdit(dir: string, edit: Edit) {
  const path = join(dir, edit.file);
  const text = readFileSync(path, 'utf8');
  const count = text.split(edit.find).length - 1;
  if (count !== 1) throw new Error(`${edit.file}: expected the text to edit exactly once, found it ${count} times: ${edit.find}`);
  writeFileSync(path, text.replace(edit.find, edit.replace));
}

/** Lines changed between two versions of one file, on the new side. */
export function diffLines(before: string, after: string, file: string): Changes {
  const dir = scratchDir('tl-diff-');
  try {
    writeFileSync(join(dir, 'a'), before);
    writeFileSync(join(dir, 'b'), after);
    const out = spawnSync('git', ['diff', '--no-index', '--unified=0', 'a', 'b'], { cwd: dir, encoding: 'utf8' }).stdout;
    const parsed = parseUnifiedDiff(out);
    const lines = Object.values(parsed.files)[0] ?? [];
    return { files: { [file]: lines } };
  } finally {
    removeDir(dir);
  }
}

export async function runBench(options: BenchOptions): Promise<{ result: BenchResult; runs: BenchRuns }> {
  const log = options.log ?? (() => {});
  const trapDir = resolve(options.trapDir);
  const labels = parseLabels(readFileSync(join(trapDir, 'labels.yml'), 'utf8'));
  const nodeModules = findNodeModules(trapDir);
  const work = scratchDir('tl-bench-');

  const copy = (name: string): string => {
    const dest = join(work, name);
    cpSync(trapDir, dest, {
      recursive: true,
      filter: (src) => !/[/\\](node_modules|reports|\.stryker-tmp)([/\\]|$)/.test(src.slice(trapDir.length)),
    });
    linkNodeModules(nodeModules, dest);
    return dest;
  };

  const runTests = (dir: string): string => {
    const run = runTool(nodeModules, 'vitest', ['run', '--reporter=junit', '--outputFile.junit=reports/junit.xml'], dir);
    const out = join(dir, 'reports', 'junit.xml');
    if (!existsSync(out)) throw new Error(`vitest wrote no JUnit file in ${dir} (exit ${run.status}):\n${run.output.slice(-2000)}`);
    return readFileSync(out, 'utf8');
  };

  let mutationMs: number | undefined;
  const runMutation = (dir: string): string | undefined => {
    if (!options.mutation) return undefined;
    const started = Date.now();
    runTool(nodeModules, 'stryker', ['run', '--reporters', 'json'], dir, true);
    mutationMs ??= Date.now() - started;
    return readFileSync(join(dir, 'reports', 'mutation', 'mutation.json'), 'utf8');
  };

  const requirementsPath = labels.requirements;
  const baseRequirements = readFileSync(join(trapDir, requirementsPath), 'utf8');

  const check = (dir: string, junit: string, mutation: string | undefined, requirementsText: string, changes?: Changes): Report =>
    runCheck({
      requirements: { path: requirementsPath, text: requirementsText },
      junit: [{ path: 'reports/junit.xml', text: junit }],
      readFile: diskReader(dir),
      root: dir,
      ...(mutation !== undefined ? { mutation: { path: 'reports/mutation/mutation.json', text: mutation } } : {}),
      baseRequirements: { path: requirementsPath, text: baseRequirements },
      changes: changes ?? { files: {} },
    });

  try {
    log('baseline: running the trap repo tests' + (options.mutation ? ' and Stryker' : ''));
    const baseDir = copy('baseline');
    const baseJunit = runTests(baseDir);
    const baseMutation = runMutation(baseDir);
    const t0 = Date.now();
    const baseline = check(baseDir, baseJunit, baseMutation, baseRequirements);
    const traceloopMs = Date.now() - t0;
    if (options.ask) {
      log('baseline: asking the AI explainer (advice only)');
      await explainReport(baseline, { ask: options.ask, model: options.model, minIntervalMs: options.minIntervalMs, readFile: diskReader(baseDir) });
    }

    const runs: BenchRuns = { baseline, drift: {}, harmless: {}, staleCode: {}, unrelated: {}, traceloopMs };
    if (mutationMs !== undefined) runs.mutationMs = mutationMs;

    for (const group of ['drift', 'harmless'] as const) {
      for (const d of labels[group]) {
        const count = baseRequirements.split(d.find).length - 1;
        if (count !== 1) throw new Error(`labels.yml ${d.id}: "${d.find}" appears ${count} times in ${requirementsPath}`);
        const edited = baseRequirements.replace(d.find, d.replace);
        runs[group][d.id] = check(baseDir, baseJunit, baseMutation, edited, diffLines(baseRequirements, edited, requirementsPath));
      }
      log(`${group}: ${labels[group].length} scenarios checked`);
    }

    for (const group of ['staleCode', 'unrelated'] as const) {
      for (const s of labels[group]) {
        const dir = copy(s.id);
        const before = readFileSync(join(dir, s.file), 'utf8');
        applyEdit(dir, s);
        const after = readFileSync(join(dir, s.file), 'utf8');
        const junit = runTests(dir);
        const mutation = runMutation(dir);
        runs[group][s.id] = check(dir, junit, mutation, baseRequirements, diffLines(before, after, s.file));
        log(`${group} ${s.id}: checked`);
      }
    }

    return { result: scoreBench(labels, runs), runs };
  } finally {
    removeDir(work);
  }
}
