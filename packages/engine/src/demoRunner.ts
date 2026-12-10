// Replays the trap repo's scripted demo PRs (examples/trap-repo/prs/*.yml) in
// temporary copies: applies each PR's edits, runs ordinary CI (the tests) and
// TraceLoop with the PR's diff, and records both results next to what the demo
// expects. Used to produce docs/demo and to check the demos before opening them.

import { spawnSync, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { Edit } from './bench.js';
import { applyEdit, diffLines, findNodeModules } from './benchRunner.js';
import { runCheck } from './check.js';
import { diskReader } from './files.js';
import type { Changes } from './gate.js';
import { renderMarkdown } from './render.js';
import type { Report } from './types.js';

export interface DemoSpec {
  file: string;
  title: string;
  story: string;
  edits: Edit[];
  ordinaryCi: 'green' | 'red';
  expect: { criterion?: string; status?: string; check: 'passed' | 'failed'; change?: string; staleLine?: string; evidence?: string; notBlocking?: string[] };
}

export interface DemoResult {
  spec: DemoSpec;
  ordinaryCiGreen: boolean;
  report: Report;
  markdown: string;
  matches: boolean;
  got: string;
}

export function readDemos(trapDir: string): DemoSpec[] {
  const dir = join(trapDir, 'prs');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.yml'))
    .sort()
    .map((f) => ({ file: f, ...(parse(readFileSync(join(dir, f), 'utf8')) as Omit<DemoSpec, 'file'>) }));
}

export function runDemos(options: { trapDir: string; mutation: boolean; log?: (l: string) => void }): DemoResult[] {
  const trapDir = resolve(options.trapDir);
  const log = options.log ?? (() => {});
  const nodeModules = findNodeModules(trapDir);
  const bin = (name: string) => join(nodeModules, '.bin', name);
  const work = mkdtempSync(join(tmpdir(), 'traceloop-demo-'));
  const requirementsPath = 'requirements.md';
  const baseRequirements = readFileSync(join(trapDir, requirementsPath), 'utf8');
  const results: DemoResult[] = [];
  try {
    for (const spec of readDemos(trapDir)) {
      const dir = join(work, spec.file.replace('.yml', ''));
      cpSync(trapDir, dir, { recursive: true, filter: (src) => !/[/\\](node_modules|reports|\.stryker-tmp)([/\\]|$)/.test(src.slice(trapDir.length)) });
      symlinkSync(nodeModules, join(dir, 'node_modules'), 'dir');
      const changes: Changes = { files: {} };
      for (const edit of spec.edits) {
        const before = readFileSync(join(dir, edit.file), 'utf8');
        applyEdit(dir, edit);
        const after = readFileSync(join(dir, edit.file), 'utf8');
        const lines = diffLines(before, after, edit.file).files[edit.file];
        const prev = changes.files[edit.file];
        changes.files[edit.file] = [...new Set([...(Array.isArray(prev) ? prev : []), ...(Array.isArray(lines) ? lines : [])])].sort((a, b) => a - b);
      }
      const ci = spawnSync(bin('vitest'), ['run', '--reporter=junit', '--outputFile.junit=reports/junit.xml'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '1' } });
      let mutation: string | undefined;
      if (options.mutation) {
        execFileSync(bin('stryker'), ['run', '--reporters', 'json'], { cwd: dir, stdio: 'pipe', env: { ...process.env, CI: '1' } });
        mutation = readFileSync(join(dir, 'reports', 'mutation', 'mutation.json'), 'utf8');
      }
      const report = runCheck({
        requirements: { path: requirementsPath, text: readFileSync(join(dir, requirementsPath), 'utf8') },
        junit: [{ path: 'reports/junit.xml', text: readFileSync(join(dir, 'reports', 'junit.xml'), 'utf8') }],
        readFile: diskReader(dir),
        ...(mutation ? { mutation: { path: 'reports/mutation/mutation.json', text: mutation } } : {}),
        baseRequirements: { path: requirementsPath, text: baseRequirements },
        changes,
        blockOnWeak: true,
        run: { pr: Number(spec.file.split('-')[0]), branch: `demo/${spec.file.replace('.yml', '')}`, event: 'pull_request' },
      });
      const c = spec.expect.criterion ? report.criteria.find((x) => x.id === spec.expect.criterion) : undefined;
      const checkGot = report.gate.passed ? 'passed' : 'failed';
      const statusOk = !spec.expect.status || c?.status === spec.expect.status;
      const evidenceOk = !spec.expect.evidence || (c?.evidence.some((e) => e.kind === spec.expect.evidence) ?? false);
      const lineOk = !spec.expect.staleLine || (c?.drift?.staleLines.some((s) => `${s.file}:${s.line}` === spec.expect.staleLine) ?? false);
      const notBlockingOk = !spec.expect.notBlocking || spec.expect.notBlocking.every((id) => report.gate.notBlocking.some((n) => n.id === id));
      const ciGreen = ci.status === 0;
      const matches = statusOk && evidenceOk && lineOk && notBlockingOk && checkGot === spec.expect.check && ciGreen === (spec.ordinaryCi === 'green');
      const got = [`ordinary CI ${ciGreen ? 'green' : 'red'}`, `TraceLoop check ${checkGot}`, c ? `${c.id} ${c.status}` : ''].filter(Boolean).join(', ');
      log(`${spec.file}: ${got}${matches ? '' : ' (DOES NOT MATCH the expected result)'}`);
      results.push({ spec, ordinaryCiGreen: ciGreen, report, markdown: renderMarkdown(report, { title: `TraceLoop · trap repo · demo: ${spec.title}` }), matches, got });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return results;
}

export function renderDemoSummary(results: DemoResult[]): string {
  const out = [
    '# The four demo PRs',
    '',
    'Each demo is a scripted pull request on the trap repo (`examples/trap-repo/prs/*.yml`). Ordinary CI runs the tests; TraceLoop runs on the same commit. Produced by `traceloop demo`.',
    '',
    '| Demo | Ordinary CI | TraceLoop | Expected | Matches |',
    '|---|---|---|---|---|',
  ];
  for (const r of results) {
    const c = r.spec.expect.criterion ? r.report.criteria.find((x) => x.id === r.spec.expect.criterion) : undefined;
    out.push(
      `| [${r.spec.title}](${r.spec.file.replace('.yml', '.md')}) | ${r.ordinaryCiGreen ? '✓ green' : '✕ red'} | ${r.report.gate.passed ? '✓ passes' : '✕ fails'}${c ? `: ${c.id} ${c.status}` : ''} | ${r.spec.expect.check}${r.spec.expect.status ? `, ${r.spec.expect.criterion} ${r.spec.expect.status}` : ''} | ${r.matches ? 'yes' : '**no**'} |`,
    );
  }
  out.push('');
  for (const r of results) out.push(`## ${r.spec.title}`, '', r.spec.story.trim(), '', `Comment: [${r.spec.file.replace('.yml', '.md')}](${r.spec.file.replace('.yml', '.md')})`, '');
  return out.join('\n');
}
