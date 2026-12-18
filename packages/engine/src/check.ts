// `runCheck` ties the engine together: parse, match, check evidence, give statuses.
// It is pure apart from the `readFile` function it is given.

import { analyseJsFile, analysePyFile, findTest, languageOf, type LocatedTest } from './assertions.js';
import type { FileReader } from './files.js';
import { compareWording, findStaleLines, type TestSource } from './drift.js';
import { decideGate, touchReasons, type Changes } from './gate.js';
import { buildGraph, suggestLinks } from './graph.js';
import { criterionMutation, describeMutant, readMutation, type MutationData } from './mutation.js';
import { matchTests } from './match.js';
import { moduleCandidates, parseJunit } from './parseJunit.js';
import { editDistance } from './meaning.js';
import { idPrefixes, parseRequirements } from './parseRequirements.js';
import { canonicalPath } from './paths.js';
import { decideStatus } from './status.js';
import {
  STATUSES,
  type AssertionCheck,
  type CriterionResult,
  type Evidence,
  type LinkedTest,
  type Report,
  type RunInfo,
  type Status,
  type TestResult,
} from './types.js';

export const VERSION = '0.1.0';

export interface CheckOptions {
  requirements: { path: string; text: string };
  junit: { path: string; text: string }[];
  /** Reads test source files, relative to the project root. */
  readFile: FileReader;
  run?: RunInfo;
  now?: Date;
  /** requirements.md on the base branch (or in the last report), for drift and the gate. */
  baseRequirements?: { path: string; text: string };
  /** Lines changed by the PR, relative to the project root. */
  changes?: Changes;
  /** Stryker's mutation.json (JS and TS only). */
  mutation?: { path: string; text: string };
  /** The project root, so absolute paths from Stryker or a JUnit reporter can be made repo-relative. */
  root?: string;
  /** Block the merge on deterministic Weak for touched promises (default: false). */
  blockOnWeak?: boolean;
}

export interface LocatedResult {
  test: TestResult;
  file?: string;
  located?: LocatedTest;
  check: AssertionCheck;
}

/** Find each test's source and run the assertion check on it. */
export function locateTests(tests: TestResult[], readFile: FileReader): Map<string, LocatedResult> {
  const fileCache = new Map<string, LocatedTest[] | null>();
  const analyse = (file: string): LocatedTest[] | null => {
    if (fileCache.has(file)) return fileCache.get(file)!;
    const source = readFile(file);
    let located: LocatedTest[] | null = null;
    if (source !== undefined) {
      const lang = languageOf(file);
      if (lang === 'ts' || lang === 'js') located = analyseJsFile(source, file);
      else if (lang === 'py') located = analysePyFile(source);
      else located = [];
    }
    fileCache.set(file, located);
    return located;
  };

  const out = new Map<string, LocatedResult>();
  for (const test of tests) {
    const candidates = test.file ? [test.file] : moduleCandidates(test.classname);
    let file: string | undefined;
    let located: LocatedTest[] | null = null;
    for (const candidate of candidates) {
      located = analyse(candidate);
      if (located !== null) {
        file = candidate;
        break;
      }
    }
    const lang = file ? languageOf(file) : 'other';
    let check: AssertionCheck;
    let match: LocatedTest | undefined;
    if (!file || located === null) {
      check = { analysed: false, language: lang, notAnalysedReason: 'test file not found', assertions: [], realCount: 0 };
    } else if (lang === 'other') {
      check = { analysed: false, language: lang, notAnalysedReason: `assertions in ${file.split('.').pop()} files are not analysed`, assertions: [], realCount: 0 };
    } else {
      match = findTest(located, test.name, test.classname);
      check = match?.check ?? { analysed: false, language: lang, notAnalysedReason: 'test body not found in its file', assertions: [], realCount: 0 };
    }
    const entry: LocatedResult = { test, check };
    if (file) entry.file = file;
    if (match) entry.located = match;
    out.set(test.key, entry);
  }
  return out;
}

const at = (file: string | undefined, line: number | undefined) => (file ? (line ? `${file}:${line}` : file) : undefined);

/** Evidence from one linked test: its result and its assertion check. */
export function testEvidence(entry: LocatedResult): Evidence[] {
  const { test, check, file } = entry;
  const out: Evidence[] = [];
  const where = at(file, check.startLine ?? test.line);
  const push = (e: Evidence) => out.push(where && !e.at ? { ...e, at: where } : e);

  if (test.outcome === 'failed') {
    push({ kind: 'test-failed', severity: 'problem', deterministic: true, message: `"${test.name}" failed${test.message ? `: ${test.message}` : ''}` });
    return out;
  }
  if (test.outcome === 'skipped' || check.problem === 'skipped-in-source') {
    push({ kind: 'test-skipped', severity: 'problem', deterministic: true, message: `"${test.name}" is skipped, so it proves nothing` });
    return out;
  }
  if (!check.analysed) {
    push({ kind: 'not-analysed', severity: 'info', deterministic: true, message: `assertions not analysed: ${check.notAnalysedReason}` });
  } else if (check.problem === 'no-assertions') {
    push({ kind: 'no-assertions', severity: 'problem', deterministic: true, message: `"${test.name}" has no assertions` });
  } else if (check.problem === 'swallowed') {
    const line = check.assertions[0]?.line;
    out.push({ kind: 'swallowed-assertions', severity: 'problem', deterministic: true, at: at(file, line) ?? where, message: `"${test.name}" can never fail: ${check.problemDetail}` });
  } else if (check.problem === 'trivial-only') {
    const line = check.assertions[0]?.line;
    out.push({ kind: 'trivial-assertions', severity: 'problem', deterministic: true, at: at(file, line) ?? where, message: `"${test.name}" ${check.problemDetail}` });
  }
  if (test.outcome === 'passed' && out.every((e) => e.severity !== 'problem')) {
    push({ kind: 'test-passed', severity: 'info', deterministic: true, message: `"${test.name}" passed with ${check.analysed ? `${check.realCount} real assertion${check.realCount === 1 ? '' : 's'}` : 'assertions not analysed'}` });
  }
  return out;
}

export function emptyCounts(): Record<Status, number> {
  return Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
}

/** The one known ID a mistyped ID most likely meant (REQ-1.12 → REQ-1.2), or undefined when it is unclear. */
export function closestId(id: string, known: string[]): string | undefined {
  const scored = known.map((k) => ({ k, d: editDistance(id, k) })).filter((x) => x.d === 1);
  return scored.length === 1 ? scored[0]!.k : undefined;
}

/** Test names with an ID whose prefix is one slip away from a real one: RQE-1.1, REG-1.1. */
export function misspelledPrefixes(tests: TestResult[], prefixes: Set<string>, known: Set<string>): { test: string; id: string; guess: string }[] {
  const out: { test: string; id: string; guess: string }[] = [];
  const list = [...prefixes];
  for (const t of tests) {
    for (const m of `${t.classname} ${t.name}`.matchAll(/(?<![A-Za-z0-9])([A-Za-z]{2,8})[-_](\d+(?:[._]\d+)+)(?![0-9])/g)) {
      const prefix = m[1]!.toUpperCase();
      if (prefixes.has(prefix)) continue;
      const near = list.filter((p) => editDistance(prefix, p) === 1 || (prefix.length === p.length && [...prefix].sort().join('') === [...p].sort().join('')));
      if (near.length !== 1) continue;
      const guess = `${near[0]}-${m[2]!.replace(/_/g, '.')}`;
      if (known.has(guess)) out.push({ test: t.name, id: `${m[1]}-${m[2]}`, guess });
    }
  }
  return out;
}

export function runCheck(options: CheckOptions): Report {
  const started = Date.now();
  const doc = parseRequirements(options.requirements.text, options.requirements.path);
  const tests = options.junit.flatMap((j) => parseJunit(j.text, j.path));
  // jest-junit and others may write absolute paths (C:\\repo\\test\\a.test.ts): make them repo-relative.
  if (options.root) {
    for (const t of tests) {
      if (!t.file) continue;
      const rel = canonicalPath(t.file, options.root);
      if (rel !== t.file) {
        t.key = t.key.replace(t.file, rel);
        t.file = rel;
      }
    }
  }
  const match = matchTests(doc, tests);
  const located = locateTests(tests, options.readFile);
  const warnings: string[] = [];
  const knownIds = doc.criteria.map((c) => c.id);
  for (const u of match.unknownIds) {
    const guess = closestId(u.id, knownIds);
    warnings.push(`"${u.test}" names ${u.id}, which is not in ${doc.file}${guess ? ` (did you mean ${guess}?)` : ''}`);
  }
  for (const m of misspelledPrefixes(tests, idPrefixes(doc), new Set(knownIds))) {
    warnings.push(`"${m.test}" names ${m.id}, which looks like a misspelling of ${m.guess}; the test is not linked to any promise`);
  }

  let mutation: MutationData | undefined;
  let mutationReason = 'no mutation report given';
  if (options.mutation) {
    try {
      mutation = readMutation(options.mutation.text, tests, options.root);
      if (mutation.bailLikely) warnings.push('Stryker seems to have stopped at the first failing test (bail). Set "disableBail": true so TraceLoop can tell which promise caught each mutant.');
      if (mutation.unmappedTests > 0) warnings.push(`${mutation.unmappedTests} tests in ${options.mutation.path} did not match a test in the JUnit results`);
    } catch (err) {
      mutationReason = `the mutation report could not be read: ${(err as Error).message}`;
      warnings.push(mutationReason);
    }
  }

  let baseWording: Map<string, string> | undefined;
  /** Base-branch IDs that are gone now, by their wording, to spot a renumbered criterion. */
  let vanished: { id: string; text: string }[] = [];
  if (options.baseRequirements) {
    try {
      const base = parseRequirements(options.baseRequirements.text, options.baseRequirements.path);
      baseWording = new Map(base.criteria.map((c) => [c.id, c.text]));
      const now = new Set(doc.criteria.map((c) => c.id));
      vanished = base.criteria.filter((c) => !now.has(c.id)).map((c) => ({ id: c.id, text: c.text }));
    } catch (err) {
      warnings.push(`base requirements could not be read: ${(err as Error).message}`);
    }
  }
  const changedLines = (file: string | undefined, start?: number, end?: number): boolean => {
    const changed = file ? options.changes?.files[file] : undefined;
    if (changed === undefined) return false;
    if (changed === 'all' || start === undefined || end === undefined) return true;
    return changed.some((l) => l >= start && l <= end);
  };

  const criteria: CriterionResult[] = doc.criteria.map((criterion) => {
    const linked = match.byCriterion.get(criterion.id) ?? [];
    const evidence: Evidence[] = [];
    const tests: LinkedTest[] = [];
    for (const test of linked) {
      const entry = located.get(test.key)!;
      evidence.push(...testEvidence(entry));
      const lt: LinkedTest = { key: test.key, name: test.name, outcome: test.outcome, assertions: entry.check.realCount };
      if (entry.file) lt.file = entry.file;
      if (entry.check.startLine) lt.startLine = entry.check.startLine;
      if (entry.check.endLine) lt.endLine = entry.check.endLine;
      // Every line of each real assertion, so a citation anywhere inside a multi-line assertion checks out
      // and a citation on the line after a one-line assertion does not.
      const real = entry.check.assertions.filter((a) => !a.trivial).flatMap((a) => Array.from({ length: (a.endLine ?? a.line) - a.line + 1 }, (_, i) => a.line + i));
      if (real.length > 0) lt.assertionLines = real;
      tests.push(lt);
    }

    // Mutation evidence: which mutants did this criterion's tests run, catch and miss?
    let code: CriterionResult['code'] = [];
    if (mutation && linked.length > 0) {
      const keys = new Set(linked.map((t) => t.key));
      const literals = criterion.meaning.filter((t) => t.kind === 'quoted' || t.kind === 'number').map((t) => t.value);
      const cm = criterionMutation(mutation, keys, literals);
      code = cm.code;
      if (cm.covered.length === 0) {
        evidence.push({ kind: 'no-mutation-evidence', severity: 'info', deterministic: true, message: 'no mutation evidence: no mutant ran under its tests' });
      } else {
        evidence.push({ kind: 'mutants-killed', severity: 'info', deterministic: true, message: `its tests caught ${cm.caught.length} of the ${cm.covered.length} mutants they ran` });
        const seen = new Set<string>();
        for (const m of cm.survivors) {
          const where = `${m.file}:${m.start.line}`;
          if (seen.has(where) || seen.size >= 5) continue;
          seen.add(where);
          evidence.push({ kind: 'mutant-survived', severity: 'problem', deterministic: true, at: where, message: `mutant at ${where} survived: ${describeMutant(m)}`, data: { mutator: m.mutator } });
        }
        if (cm.caughtNone) {
          const example = cm.covered.find((m) => m.status === 'survived');
          evidence.push({
            kind: 'mutants-unchecked',
            severity: 'problem',
            deterministic: true,
            ...(example ? { at: `${example.file}:${example.start.line}` } : {}),
            message: `its tests ran ${cm.covered.length} mutants and caught none of them${example ? ` (for example ${describeMutant(example)} at ${example.file}:${example.start.line} survived)` : ''}`,
          });
        }
        // Stale evidence: code behind the promise changed and its new lines are not checked.
        if (options.changes) {
          const onChanged = cm.covered.filter((m) => {
            const lines = options.changes!.files[m.file];
            return lines === 'all' || (lines !== undefined && lines.includes(m.start.line));
          });
          // Only survivors in code these tests check count: the tests caught a mutant on the same
          // line, or the survivor already counts against the promise. Code they merely pass
          // through belongs to whichever promise checks it (multi-test attribution).
          const checkedLines = new Set(cm.caught.map((m) => `${m.file}:${m.start.line}`));
          const lived = onChanged.filter((m) => m.status === 'survived' && (cm.survivors.includes(m) || checkedLines.has(`${m.file}:${m.start.line}`)));
          if (lived.length > 0) {
            evidence.push({
              kind: 'stale-code',
              severity: 'problem',
              deterministic: true,
              at: `${lived[0]!.file}:${lived[0]!.start.line}`,
              message: `code behind it changed and ${lived.length} of ${onChanged.length} mutants on the changed lines survived (stale evidence)`,
            });
          }
        }
      }
    } else if (linked.length > 0) {
      evidence.push({ kind: 'no-mutation-evidence', severity: 'info', deterministic: true, message: `no mutation evidence (${mutationReason})` });
    }

    // Drift: compare the wording with the base branch (or the last report).
    let drift: CriterionResult['drift'];
    let reverify = false;
    const before = baseWording?.get(criterion.id);
    let renumberReason: string | undefined;
    if (baseWording && before === undefined) {
      drift = { state: 'new', changes: [], oldValues: [], staleLines: [], cleared: false };
      // Same promise under a new ID? Tests that still name the old ID now prove nothing.
      const old = vanished.find((v) => compareWording(v.text, criterion.text).state !== 'changed');
      if (old) {
        drift.renamedFrom = old.id;
        const orphans = [...new Set(match.unknownIds.filter((u) => u.id === old.id).map((u) => u.test))];
        if (orphans.length > 0) {
          renumberReason = `renumbered from ${old.id}, but ${orphans.length} test${orphans.length === 1 ? ' still names' : 's still name'} ${old.id} (${orphans.map((t) => `"${t}"`).join(', ')}), so ${orphans.length === 1 ? 'it no longer counts' : 'they no longer count'} for it`;
          evidence.push({ kind: 'renumbered', severity: 'problem', deterministic: true, at: `${doc.file}:${criterion.line}`, message: renumberReason });
        } else {
          evidence.push({ kind: 'renumbered', severity: 'info', deterministic: true, at: `${doc.file}:${criterion.line}`, message: `renumbered from ${old.id}` });
        }
      }
    } else if (before !== undefined && before !== criterion.text) {
      const cmp = compareWording(before, criterion.text);
      if (cmp.state === 'changed') {
        const sources: TestSource[] = [];
        for (const test of linked) {
          const entry = located.get(test.key)!;
          const text = entry.file ? options.readFile(entry.file) : undefined;
          if (!entry.file || text === undefined || !entry.check.startLine || !entry.check.endLine) continue;
          sources.push({ file: entry.file, startLine: entry.check.startLine, endLine: entry.check.endLine, lines: text.split(/\r?\n/), assertionLines: entry.check.assertions.map((a) => a.line) });
        }
        const staleLines = findStaleLines(sources, cmp.oldValues);
        const literalStale = staleLines.filter((s) => s.value !== 'asserts the old meaning');
        const updated = linked.filter((t) => {
          const e = located.get(t.key)!;
          return t.outcome === 'passed' && changedLines(e.file, e.check.startLine, e.check.endLine);
        });
        const cleared = updated.length > 0 && literalStale.length === 0;
        drift = { state: 'changed', previousText: before, changes: cmp.changes, oldValues: cmp.oldValues, staleLines, cleared };
        const label = cmp.changes.map((c) => c.label).join('; ');
        if (cleared) {
          drift.clearedBy = updated.map((t) => t.name);
          evidence.push({ kind: 'drift-cleared', severity: 'info', deterministic: true, at: `${doc.file}:${criterion.line}`, message: `wording changed (${label}) and ${updated.map((t) => `"${t.name}"`).join(', ')} was updated in the same PR and passes` });
        } else {
          reverify = linked.length > 0;
          evidence.push({ kind: 'drift', severity: 'problem', deterministic: true, at: `${doc.file}:${criterion.line}`, message: `wording changed: ${label}`, data: { before, after: criterion.text } });
          for (const s of (literalStale.length > 0 ? literalStale : staleLines).slice(0, 8)) {
            evidence.push({ kind: 'stale-test-line', severity: 'problem', deterministic: true, at: `${s.file}:${s.line}`, message: s.value === 'asserts the old meaning' ? `${s.file}:${s.line} still asserts the old meaning` : `${s.file}:${s.line} still holds ${/^\d/.test(s.value) ? s.value : `"${s.value}"`}` });
          }
        }
      } else {
        drift = { state: cmp.state, previousText: before, changes: [], oldValues: [], staleLines: [], cleared: false };
      }
    }

    const { status, reasons } = decideStatus({
      linkedTests: linked.length,
      failedTests: linked.filter((t) => t.outcome === 'failed').length,
      evidence,
      reverify,
    });
    if (renumberReason && status === 'untested') reasons.unshift(renumberReason);
    return {
      id: criterion.id,
      requirementId: criterion.requirementId,
      text: criterion.text,
      line: criterion.line,
      meaning: criterion.meaning,
      status,
      reasons,
      tests,
      code,
      evidence,
      touched: false,
      touchReasons: [],
      blocking: false,
      ...(drift ? { drift } : {}),
    };
  });

  if (options.changes) {
    const ctx = { changes: options.changes, requirementsPath: options.requirements.path, ...(baseWording ? { baseWording } : {}) };
    for (const c of criteria) {
      c.touchReasons = touchReasons(c, ctx);
      c.touched = c.touchReasons.length > 0;
    }
  }
  const gate = decideGate(criteria, options.blockOnWeak ?? false);

  const byStatus = emptyCounts();
  for (const c of criteria) byStatus[c.status]++;
  const requirements = doc.requirements.map((r) => ({ id: r.id, title: r.title, ...(r.why ? { why: r.why } : {}), criteria: r.criteria.map((c) => c.id) }));

  return {
    schema: 'traceloop/report@1',
    generatedAt: (options.now ?? new Date()).toISOString(),
    tool: { name: 'traceloop', version: VERSION },
    run: options.run ?? {},
    summary: { total: criteria.length, kept: byStatus.verified, byStatus, touched: criteria.filter((c) => c.touched).length },
    gate,
    mutation: mutation?.summary ?? { available: false, reason: `no mutation evidence: ${mutationReason}` },
    ai: { enabled: false, reason: 'not configured', answers: 0, fromCache: 0, citations: 0, citationsOk: 0 },
    requirements,
    criteria,
    graph: buildGraph(requirements, criteria),
    suggestions: suggestLinks(mutation, match.unlinked, criteria),
    unlinkedTests: match.unlinked.length,
    warnings,
    durationMs: Date.now() - started,
  };
}
