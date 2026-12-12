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
