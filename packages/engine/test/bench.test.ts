import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseLabels, renderBench, scoreBench, type BenchRuns, type CriterionResult, type Evidence, type Report, type Status } from '../src/index.js';

const labels = parseLabels(`
weak:
  - { criterion: REQ-1.1, trap: no-assertion }
  - { criterion: REQ-1.2, trap: wrong-function }
good: [REQ-2.1, REQ-2.2]
drift:
  - { id: D1, kind: number, criterion: REQ-2.1, find: "5", replace: "3", change: "5 → 3", staleLine: "t.test.ts:9" }
harmless:
  - { id: H1, kind: spacing, criterion: REQ-2.2, find: " ", replace: "  " }
staleCode:
  - { id: C1, criterion: REQ-2.1, file: src/a.ts, find: a, replace: b }
unrelated:
  - { id: U1, file: README.md, find: a, replace: b }
untagged:
  - { test: "untagged one", file: t.test.ts, criterion: REQ-2.1 }
`);

const ai: Evidence = { kind: 'ai', severity: 'problem', deterministic: false, message: 'clause never checked', data: { citationsOk: true } };
const det: Evidence = { kind: 'no-assertions', severity: 'problem', deterministic: true, message: 'no assertions' };

function crit(id: string, status: Status, evidence: Evidence[] = [], extra: Partial<CriterionResult> = {}): CriterionResult {
  return { id, requirementId: id.split('.')[0]!, text: '', line: 1, meaning: [], status, reasons: [], tests: [], code: [], evidence, touched: false, touchReasons: [], blocking: false, ...extra };
}

function report(criteria: CriterionResult[], extra: Partial<Report> = {}): Report {
  return {
    criteria,
    suggestions: [],
    gate: { passed: true, blocking: [], notBlocking: [], blockOnWeak: false },
    ai: { enabled: false, answers: 0, fromCache: 0, citations: 0, citationsOk: 0 },
    ...extra,
  } as unknown as Report;
}

describe('benchmark scoring', () => {
  test('REQ-6.1 scores every metric against labels.yml and counts AI separately', () => {
    const runs: BenchRuns = {
      baseline: report(
        [crit('REQ-1.1', 'weak', [det]), crit('REQ-1.2', 'weak', [ai]), crit('REQ-2.1', 'verified'), crit('REQ-2.2', 'weak', [det])],
        { suggestions: [{ test: 'untagged one', criterion: 'REQ-2.2', overlap: 0.4, sharedLines: 2 }, { test: 'untagged one', criterion: 'REQ-2.1', overlap: 0.9, sharedLines: 5 }] },
      ),
      drift: {
        D1: report([crit('REQ-2.1', 'reverify', [], { drift: { state: 'changed', changes: [{ kind: 'number', before: '5', after: '3', label: '5 → 3' }], oldValues: ['5'], staleLines: [{ file: 't.test.ts', line: 9, text: 'x', value: '5' }], cleared: false } })]),
      },
      harmless: { H1: report([crit('REQ-2.2', 'verified')]) },
      staleCode: { C1: report([crit('REQ-2.1', 'weak', [{ ...det, kind: 'stale-code' }])]) },
      unrelated: { U1: report([], { gate: { passed: false, blocking: [{ id: 'REQ-9.9', status: 'untested', reason: 'x' }], notBlocking: [], blockOnWeak: false } }) },
      traceloopMs: 1200,
      mutationMs: 9000,
    };
    const result = scoreBench(labels, runs, new Date('2026-12-13T00:00:00Z'));
    const m = Object.fromEntries(result.metrics.map((x) => [x.name, x]));
    expect(m['Weak-test catch rate']).toMatchObject({ hit: 1, hitWithAi: 2, of: 2 });
    expect(m['False Weak on good tests']).toMatchObject({ hit: 1, of: 2, pass: false });
    expect(m['Drift catch rate']).toMatchObject({ hit: 1, of: 1, pass: true });
    expect(m['Right stale-line pointer']).toMatchObject({ hit: 1, of: 1 });
    expect(m['Harmless edits ignored']).toMatchObject({ hit: 1, of: 1 });
    expect(m['Stale-code catch rate']).toMatchObject({ hit: 1, of: 1 });
    expect(m['Fair gate false blocks']).toMatchObject({ hit: 1, of: 1, pass: false });
    expect(m['Link suggestion precision']).toMatchObject({ hit: 1, of: 1 });
    expect(m['Run time']!.value).toBe('TraceLoop 1.20 s; mutation 9.0 s');

    const printed = renderBench(result);
    for (const metric of result.metrics) expect(printed).toContain(metric.name);
    expect(printed).toContain('fair-gate  U1 (README.md): expected check passes, got fails: REQ-9.9');
  });
});

describe('the traceloop bench command', () => {
  test('REQ-6.1 traceloop bench runs on the trap repo, scores it against labels.yml and prints every metric', () => {
    const root = resolve(__dirname, '../../..');
    const out = join(mkdtempSync(join(tmpdir(), 'tl-bench-')), 'bench.json');
    // The real command, run as a user would. --no-mutation keeps it fast; CI runs the full version.
    const run = spawnSync(process.execPath, [resolve(root, 'node_modules/tsx/dist/cli.mjs'), 'packages/engine/src/cli.ts', 'bench', '--trap', 'examples/trap-repo', '--no-mutation', '--json', out], { cwd: root, encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '' } });
    expect(run.status, run.stderr).toBe(0);
    const names = ['Weak-test catch rate', 'False Weak on good tests', 'Drift catch rate', 'Right stale-line pointer', 'Harmless edits ignored', 'Stale-code catch rate', 'Fair gate false blocks', 'Link suggestion precision', 'AI citations that check out', 'Run time'];
    for (const name of names) expect(run.stdout).toContain(name);
    const result = JSON.parse(readFileSync(out, 'utf8')) as { metrics: { name: string; of: number }[] };
    expect(result.metrics.map((m) => m.name)).toEqual(names);
    // Scored against labels.yml: its 10 weak traps and 6 drift edits are the denominators.
    const by = Object.fromEntries(result.metrics.map((m) => [m.name, m]));
    expect(by['Weak-test catch rate']!.of).toBe(10);
    expect(by['Drift catch rate']!.of).toBe(6);
  }, 120_000);
});
