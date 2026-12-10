// Mutation evidence from StrykerJS's standard report (mutation-testing-report-schema).
//
// For every mutant the report lists the tests that ran it (coveredBy) and the
// tests that caught it (killedBy). TraceLoop maps those tests to criteria, so a
// surviving mutant becomes evidence against a promise, not just a file score.

import type { CodeRange, MutationSummary, TestResult } from './types.js';

interface Position {
  line: number;
  column: number;
}

interface RawMutant {
  id: string;
  mutatorName: string;
  replacement?: string;
  status: string;
  location: { start: Position; end: Position };
  coveredBy?: string[];
  killedBy?: string[];
  static?: boolean;
}

interface RawReport {
  files: Record<string, { source?: string; mutants: RawMutant[] }>;
  testFiles?: Record<string, { tests: { id: string; name: string }[] }>;
}

export interface Mutant {
  id: string;
  file: string;
  mutator: string;
  original: string;
  replacement: string;
  status: 'killed' | 'survived' | 'no-coverage' | 'other';
  start: Position;
  end: Position;
  /** TraceLoop test keys (from JUnit) that ran the mutant. */
  coveredBy: string[];
  killedBy: string[];
}

export interface MutationData {
  mutants: Mutant[];
  summary: MutationSummary;
  /** True when no mutant lists more than one killer: Stryker probably ran with bail on. */
  bailLikely: boolean;
  unmappedTests: number;
}

const norm = (s: string) => s.replace(/ > /g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

export class MutationError extends Error {}

export function readMutation(text: string, tests: TestResult[]): MutationData {
  let raw: RawReport;
  try {
    raw = JSON.parse(text) as RawReport;
  } catch (err) {
    throw new MutationError(`mutation report is not valid JSON (${(err as Error).message})`);
  }
  if (!raw || typeof raw.files !== 'object') throw new MutationError('mutation report has no "files" (is it Stryker\'s JSON reporter output?)');

  // Map Stryker's test ids to TraceLoop's test keys by file and name.
  const byFileAndName = new Map<string, string>();
  const byName = new Map<string, string[]>();
  for (const t of tests) {
    const n = norm(t.name);
    if (t.file) byFileAndName.set(`${t.file}::${n}`, t.key);
    byName.set(n, [...(byName.get(n) ?? []), t.key]);
  }
  const idToKey = new Map<string, string>();
  let unmapped = 0;
  for (const [file, tf] of Object.entries(raw.testFiles ?? {})) {
    for (const t of tf.tests) {
      const n = norm(t.name);
      const key = byFileAndName.get(`${file}::${n}`) ?? (byName.get(n)?.length === 1 ? byName.get(n)![0] : undefined);
      if (key) idToKey.set(t.id, key);
      else unmapped++;
    }
  }

  const mutants: Mutant[] = [];
  let multiKiller = false;
  for (const [file, f] of Object.entries(raw.files)) {
    const lines = (f.source ?? '').split('\n');
    for (const m of f.mutants) {
      const original = sliceSource(lines, m.location.start, m.location.end);
      const status = m.status === 'Killed' || m.status === 'Timeout' ? 'killed' : m.status === 'Survived' ? 'survived' : m.status === 'NoCoverage' ? 'no-coverage' : 'other';
      if ((m.killedBy?.length ?? 0) > 1) multiKiller = true;
      mutants.push({
        id: m.id,
        file,
        mutator: m.mutatorName,
        original,
        replacement: m.replacement ?? '',
        status,
        start: m.location.start,
        end: m.location.end,
        coveredBy: (m.coveredBy ?? []).map((id) => idToKey.get(id)).filter((k): k is string => k !== undefined),
        killedBy: (m.killedBy ?? []).map((id) => idToKey.get(id)).filter((k): k is string => k !== undefined),
      });
    }
  }
  const killed = mutants.filter((m) => m.status === 'killed').length;
  const survived = mutants.filter((m) => m.status === 'survived').length;
  const noCoverage = mutants.filter((m) => m.status === 'no-coverage').length;
  const scored = killed + survived + noCoverage;
  return {
    mutants,
    summary: { available: true, mutants: mutants.length, killed, survived, noCoverage, score: scored === 0 ? 0 : Math.round((killed / scored) * 1000) / 10 },
    bailLikely: !multiKiller && killed > 0,
    unmappedTests: unmapped,
  };
}

function sliceSource(lines: string[], start: Position, end: Position): string {
  if (lines.length === 0) return '';
  if (start.line === end.line) return (lines[start.line - 1] ?? '').slice(start.column - 1, end.column - 1);
  const first = (lines[start.line - 1] ?? '').slice(start.column - 1);
  return `${first}…`;
}

const pos = (p: Position) => p.line * 1_000_000 + p.column;

export function overlaps(a: Mutant, b: Mutant): boolean {
  return a.file === b.file && pos(a.start) < pos(b.end) && pos(b.start) < pos(a.end);
}

/** A mutant that breaks every test that runs it says nothing about any one promise. */
export function isCrash(m: Mutant): boolean {
  return m.status === 'killed' && m.coveredBy.length >= 2 && m.coveredBy.every((k) => m.killedBy.includes(k));
}

export interface CriterionMutation {
  covered: Mutant[];
  /** Mutants the criterion's own tests caught, excluding crash mutants. */
  caught: Mutant[];
  /** Surviving mutants inside code the criterion's tests demonstrably check. */
  survivors: Mutant[];
  /** The tests ran mutants they could have caught and caught none of them. */
  caughtNone: boolean;
  code: CodeRange[];
}

const sameRange = (a: Mutant, b: Mutant) =>
  a.file === b.file && pos(a.start) === pos(b.start) && pos(a.end) === pos(b.end);

/**
 * Which surviving mutants count against a criterion. A survivor counts when the
 * criterion's tests ran it and either
 *   - they caught another mutant of the very same expression (they check it, but
 *     miss this variant: a wrong boundary), or
 *   - the mutated code holds a value the criterion names (its quoted text or a
 *     number), so the promise's own value can change unnoticed.
 * Survivors in code the tests only pass through are not held against them.
 */
export function criterionMutation(data: MutationData, testKeys: Set<string>, literals: string[] = []): CriterionMutation {
  const covered = data.mutants.filter((m) => m.coveredBy.some((k) => testKeys.has(k)));
  const caught = covered.filter((m) => m.status === 'killed' && !isCrash(m) && m.killedBy.some((k) => testKeys.has(k)));
  const names = literals.filter((l) => l.length > 0);
  const survivors = covered.filter(
    (m) =>
      m.status === 'survived' &&
      (caught.some((k) => sameRange(k, m)) || names.some((l) => new RegExp(`(?<![\\w.])${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`).test(m.original))),
  );
  const informative = covered.filter((m) => (m.status === 'survived' || (m.status === 'killed' && !isCrash(m))));
  const caughtNone = !data.bailLikely && informative.length > 0 && caught.length === 0;

  const byFile = new Map<string, Set<number>>();
  for (const m of covered) {
    const set = byFile.get(m.file) ?? new Set<number>();
    for (let l = m.start.line; l <= m.end.line; l++) set.add(l);
    byFile.set(m.file, set);
  }
  const code = [...byFile.entries()].map(([file, lines]) => ({ file, lines: [...lines].sort((a, b) => a - b) }));
  return { covered, caught, survivors, caughtNone, code };
}

export function describeMutant(m: Mutant): string {
  if (m.mutator === 'BlockStatement') return `the block at line ${m.start.line} emptied`;
  const clip = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
  const replacement = m.replacement.trim() === '' ? '(removed)' : clip(m.replacement.replace(/\s+/g, ' '));
  return m.original ? `${clip(m.original.replace(/\s+/g, ' '))} → ${replacement}` : `${m.mutator} → ${replacement}`;
}
