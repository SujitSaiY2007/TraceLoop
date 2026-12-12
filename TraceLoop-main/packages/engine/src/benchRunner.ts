// Runs every labelled scenario of a trap repo and hands the reports to scoreBench.
// Each scenario runs in its own copy of the trap repo, so nothing is changed in place.

import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
    if (existsSync(join(dir, 'node_modules', '.bin', 'vitest'))) return join(dir, 'node_modules');
    const up = dirname(dir);
    if (up === dir) throw new Error(`no node_modules with vitest found above ${from}`);
    dir = up;
  }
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
  const dir = mkdtempSync(join(tmpdir(), 'traceloop-diff-'));
  try {
    writeFileSync(join(dir, 'a'), before);
    writeFileSync(join(dir, 'b'), after);
    const out = spawnSync('git', ['diff', '--no-index', '--unified=0', 'a', 'b'], { cwd: dir, encoding: 'utf8' }).stdout;
    const parsed = parseUnifiedDiff(out);
    const lines = Object.values(parsed.files)[0] ?? [];
    return { files: { [file]: lines } };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function runBench(options: BenchOptions): Promise<{ result: BenchResult; runs: BenchRuns }> {
  const log = options.log ?? (() => {});
  const trapDir = resolve(options.trapDir);
  const labels = parseLabels(readFileSync(join(trapDir, 'labels.yml'), 'utf8'));
  const nodeModules = findNodeModules(trapDir);
  const bin = (name: string) => join(nodeModules, '.bin', name);
  const work = mkdtempSync(join(tmpdir(), 'traceloop-bench-'));

  const copy = (name: string): string => {
    const dest = join(work, name);
    cpSync(trapDir, dest, {
      recursive: true,
      filter: (src) => !/[/\\](node_modules|reports|\.stryker-tmp)([/\\]|$)/.test(src.slice(trapDir.length)),
    });
    symlinkSync(nodeModules, join(dest, 'node_modules'), 'dir');
    return dest;
  };

  const runTests = (dir: string): string => {
    spawnSync(bin('vitest'), ['run', '--reporter=junit', '--outputFile.junit=reports/junit.xml'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1' } });
    return readFileSync(join(dir, 'reports', 'junit.xml'), 'utf8');
  };

  let mutationMs: number | undefined;
  const runMutation = (dir: string): string | undefined => {
    if (!options.mutation) return undefined;
    const started = Date.now();
    execFileSync(bin('stryker'), ['run', '--reporters', 'json'], { cwd: dir, stdio: 'pipe', env: { ...process.env, CI: '1' } });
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
    rmSync(work, { recursive: true, force: true });
  }
}
