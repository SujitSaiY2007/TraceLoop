// `runCheck` ties the engine together: parse, match, check evidence, give statuses.
// It is pure apart from the `readFile` function it is given.

import { analyseJsFile, analysePyFile, findTest, languageOf, type LocatedTest } from './assertions.js';
import type { FileReader } from './files.js';
import { decideGate, touchReasons, type Changes } from './gate.js';
import { matchTests } from './match.js';
import { moduleCandidates, parseJunit } from './parseJunit.js';
import { parseRequirements } from './parseRequirements.js';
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

export function runCheck(options: CheckOptions): Report {
  const started = Date.now();
  const doc = parseRequirements(options.requirements.text, options.requirements.path);
  const tests = options.junit.flatMap((j) => parseJunit(j.text, j.path));
  const match = matchTests(doc, tests);
  const located = locateTests(tests, options.readFile);
  const warnings: string[] = [];
  for (const u of match.unknownIds) warnings.push(`"${u.test}" names ${u.id}, which is not in ${doc.file}`);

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
      tests.push(lt);
    }
    const { status, reasons } = decideStatus({
      linkedTests: linked.length,
      failedTests: linked.filter((t) => t.outcome === 'failed').length,
      evidence,
      reverify: false,
    });
    return {
      id: criterion.id,
      requirementId: criterion.requirementId,
      text: criterion.text,
      line: criterion.line,
      meaning: criterion.meaning,
      status,
      reasons,
      tests,
      code: [],
      evidence,
      touched: false,
      touchReasons: [],
      blocking: false,
    };
  });

  if (options.changes) {
    let baseWording: Map<string, string> | undefined;
    if (options.baseRequirements) {
      try {
        const base = parseRequirements(options.baseRequirements.text, options.baseRequirements.path);
        baseWording = new Map(base.criteria.map((c) => [c.id, c.text]));
      } catch (err) {
        warnings.push(`base requirements could not be read: ${(err as Error).message}`);
      }
    }
    const ctx = { changes: options.changes, requirementsPath: options.requirements.path, ...(baseWording ? { baseWording } : {}) };
    for (const c of criteria) {
      c.touchReasons = touchReasons(c, ctx);
      c.touched = c.touchReasons.length > 0;
    }
  }
  const gate = decideGate(criteria, options.blockOnWeak ?? false);

  const byStatus = emptyCounts();
  for (const c of criteria) byStatus[c.status]++;

  return {
    schema: 'traceloop/report@1',
    generatedAt: (options.now ?? new Date()).toISOString(),
    tool: { name: 'traceloop', version: VERSION },
    run: options.run ?? {},
    summary: { total: criteria.length, kept: byStatus.verified, byStatus, touched: criteria.filter((c) => c.touched).length },
    gate,
    mutation: { available: false, reason: 'no mutation report given' },
    ai: { enabled: false, reason: 'not configured', answers: 0, fromCache: 0, citations: 0, citationsOk: 0 },
    requirements: doc.requirements.map((r) => ({ id: r.id, title: r.title, ...(r.why ? { why: r.why } : {}), criteria: r.criteria.map((c) => c.id) })),
    criteria,
    graph: { nodes: [], edges: [] },
    suggestions: [],
    unlinkedTests: match.unlinked.length,
    warnings,
    durationMs: Date.now() - started,
  };
}
