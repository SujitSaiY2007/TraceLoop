// Scores TraceLoop against a trap repo's labels.yml. Pure: the runner in
// benchRunner.ts produces the reports, this file only compares them with the labels.

import { parse as parseYaml } from 'yaml';
import { weakOnlyFromAi } from './status.js';
import type { CriterionResult, Report, Status } from './types.js';

export interface Edit {
  file: string;
  find: string;
  replace: string;
}

export interface Labels {
  version: number;
  requirements: string;
  weak: { criterion: string; trap: string; note?: string }[];
  good: string[];
  untested: string[];
  drift: { id: string; kind: string; criterion: string; find: string; replace: string; change: string; staleLine: string }[];
  harmless: { id: string; kind: string; criterion: string; find: string; replace: string }[];
  staleCode: (Edit & { id: string; criterion: string; note?: string })[];
  unrelated: (Edit & { id: string; note?: string })[];
  untagged: { test: string; file: string; criterion: string }[];
}

export function parseLabels(text: string): Labels {
  const raw = parseYaml(text) as Partial<Labels>;
  return {
    version: raw.version ?? 1,
    requirements: raw.requirements ?? 'requirements.md',
    weak: raw.weak ?? [],
    good: raw.good ?? [],
    untested: raw.untested ?? [],
    drift: raw.drift ?? [],
    harmless: raw.harmless ?? [],
    staleCode: raw.staleCode ?? [],
    unrelated: raw.unrelated ?? [],
    untagged: raw.untagged ?? [],
  };
}

export interface BenchRuns {
  baseline: Report;
  drift: Record<string, Report>;
  harmless: Record<string, Report>;
  staleCode: Record<string, Report>;
  unrelated: Record<string, Report>;
  /** Time of the TraceLoop step on the baseline, and of the mutation step if it ran. */
  traceloopMs: number;
  mutationMs?: number;
}

export interface Metric {
  name: string;
  measuredOn: string;
  target: string;
  hit: number;
  of: number;
  /** Same metric counting AI evidence too, when it differs in meaning. */
  hitWithAi?: number;
  pass: boolean;
  /** For "lower is better" metrics. */
  lowerIsBetter?: boolean;
  value: string;
}

export interface CaseResult {
  metric: string;
  id: string;
  expected: string;
  got: string;
  ok: boolean;
}

export interface BenchResult {
  schema: 'traceloop/bench@1';
  generatedAt: string;
  metrics: Metric[];
  cases: CaseResult[];
  ai: { answers: number; citations: number; citationsOk: number };
}

const find = (r: Report | undefined, id: string): CriterionResult | undefined => r?.criteria.find((c) => c.id === id);

/** The status TraceLoop would give without the AI step. */
export function deterministicStatus(c: CriterionResult): Status {
  return c.status === 'weak' && weakOnlyFromAi(c.evidence) ? 'verified' : c.status;
}

function metric(name: string, measuredOn: string, target: string, hit: number, of: number, pass: boolean, extra: Partial<Metric> = {}): Metric {
  return { name, measuredOn, target, hit, of, pass, value: `${hit} of ${of}`, ...extra };
}

export function scoreBench(labels: Labels, runs: BenchRuns, now = new Date()): BenchResult {
  const cases: CaseResult[] = [];
  const add = (m: string, id: string, expected: string, got: string, ok: boolean) => cases.push({ metric: m, id, expected, got, ok });

  // Weak-test catch rate, deterministic and with AI.
  let weakDet = 0;
  let weakAi = 0;
  for (const w of labels.weak) {
    const c = find(runs.baseline, w.criterion);
    const det = c ? deterministicStatus(c) : 'missing';
    const all = c?.status ?? 'missing';
    if (det === 'weak') weakDet++;
    if (all === 'weak') weakAi++;
    add('weak', `${w.criterion} (${w.trap})`, 'weak', all === det ? all : `${det} (with AI: ${all})`, all === 'weak');
  }

  let falseDet = 0;
  let falseAi = 0;
  for (const id of labels.good) {
    const c = find(runs.baseline, id);
    const det = c ? deterministicStatus(c) : 'missing';
    const all = c?.status ?? 'missing';
    if (det !== 'verified') falseDet++;
    if (all !== 'verified') falseAi++;
    add('good', id, 'verified', all === det ? all : `${det} (with AI: ${all})`, all === 'verified');
  }

  let driftHit = 0;
  let pointerHit = 0;
  for (const d of labels.drift) {
    const c = find(runs.drift[d.id], d.criterion);
    const caught = c?.status === 'reverify';
    if (caught) driftHit++;
    const lines = c?.drift?.staleLines.map((s) => `${s.file}:${s.line}`) ?? [];
    const pointed = lines.includes(d.staleLine);
    if (pointed) pointerHit++;
    add('drift', `${d.id} ${d.criterion} (${d.kind})`, `reverify, ${d.change}`, `${c?.status ?? 'missing'}${c?.drift?.changes.length ? `, ${c.drift.changes.map((x) => x.label).join('; ')}` : ''}`, caught);
    add('stale-line', `${d.id} ${d.criterion}`, d.staleLine, lines.join(', ') || 'none', pointed);
  }

  let harmlessOk = 0;
  for (const h of labels.harmless) {
    const c = find(runs.harmless[h.id], h.criterion);
    const ok = c !== undefined && c.status !== 'reverify';
    if (ok) harmlessOk++;
    add('harmless', `${h.id} ${h.criterion} (${h.kind})`, 'not reverify', c?.status ?? 'missing', ok);
  }

  let staleHit = 0;
  for (const s of labels.staleCode) {
    const c = find(runs.staleCode[s.id], s.criterion);
    const ok = c?.status === 'weak' && c.evidence.some((e) => e.kind === 'stale-code');
    if (ok) staleHit++;
    add('stale-code', `${s.id} ${s.criterion}`, 'weak (stale evidence)', c ? `${c.status}${c.evidence.some((e) => e.kind === 'stale-code') ? ' (stale evidence)' : ''}` : 'missing', ok);
  }

  let falseBlocks = 0;
  for (const u of labels.unrelated) {
    const r = runs.unrelated[u.id];
    const passed = r?.gate.passed ?? false;
    if (!passed) falseBlocks++;
    add('fair-gate', `${u.id} (${u.note ?? u.file})`, 'check passes', passed ? 'passes' : `fails: ${r?.gate.blocking.map((b) => b.id).join(', ') ?? 'no report'}`, passed);
  }

  let linkHit = 0;
  for (const u of labels.untagged) {
    const top = runs.baseline.suggestions
      .filter((s) => s.test === u.test)
      .sort((a, b) => b.overlap - a.overlap)[0];
    const ok = top?.criterion === u.criterion;
    if (ok) linkHit++;
    add('link', u.test, u.criterion, top ? `${top.criterion} (${Math.round(top.overlap * 100)}%)` : 'no suggestion', ok);
  }

  const reports = [runs.baseline, ...Object.values(runs.drift), ...Object.values(runs.harmless), ...Object.values(runs.staleCode), ...Object.values(runs.unrelated)];
  const ai = reports.reduce(
    (acc, r) => ({ answers: acc.answers + r.ai.answers, citations: acc.citations + r.ai.citations, citationsOk: acc.citationsOk + r.ai.citationsOk }),
    { answers: 0, citations: 0, citationsOk: 0 },
  );

  const nWeak = labels.weak.length;
  const nGood = labels.good.length;
  const nDrift = labels.drift.length;
  const metrics: Metric[] = [
    metric('Weak-test catch rate', `${nWeak} weak tests`, 'At least 8 of 10', weakDet, nWeak, weakDet >= Math.ceil(nWeak * 0.8), { hitWithAi: weakAi }),
    metric('False Weak on good tests', `${nGood} good tests`, 'At most 1 of 10', falseDet, nGood, falseDet <= Math.floor(nGood * 0.1), { hitWithAi: falseAi, lowerIsBetter: true }),
    metric('Drift catch rate', `${nDrift} meaning changes`, '6 of 6', driftHit, nDrift, driftHit === nDrift),
    metric('Right stale-line pointer', `${nDrift} meaning changes`, 'At least 5 of 6', pointerHit, nDrift, pointerHit >= Math.ceil(nDrift * (5 / 6))),
    metric('Harmless edits ignored', `${labels.harmless.length} controls`, '3 of 3', harmlessOk, labels.harmless.length, harmlessOk === labels.harmless.length),
    metric('Stale-code catch rate', `${labels.staleCode.length} code changes`, 'At least 2 of 3', staleHit, labels.staleCode.length, staleHit >= Math.ceil(labels.staleCode.length * (2 / 3))),
    metric('Fair gate false blocks', `${labels.unrelated.length} unrelated PRs`, '0 of 3', falseBlocks, labels.unrelated.length, falseBlocks === 0, { lowerIsBetter: true }),
    metric('Link suggestion precision', `${labels.untagged.length} untagged tests`, 'At least 4 of 6 correct', linkHit, labels.untagged.length, linkHit >= Math.ceil(labels.untagged.length * (4 / 6))),
    {
      name: 'AI citations that check out',
      measuredOn: 'Every AI answer in the run',
      target: 'Report the share',
      hit: ai.citationsOk,
      of: ai.citations,
      pass: true,
      value: ai.answers === 0 ? 'AI not run (no key)' : `${ai.citationsOk} of ${ai.citations}`,
    },
    {
      name: 'Run time',
      measuredOn: 'Trap repo',
      target: 'TraceLoop under 30 s; mutation under 5 min',
      hit: runs.traceloopMs,
      of: runs.mutationMs ?? 0,
      pass: runs.traceloopMs < 30_000 && (runs.mutationMs ?? 0) < 300_000,
      value: `TraceLoop ${(runs.traceloopMs / 1000).toFixed(2)} s${runs.mutationMs !== undefined ? `; mutation ${(runs.mutationMs / 1000).toFixed(1)} s` : '; mutation not run'}`,
    },
  ];
  // Show the AI column only where it changes the number.
  for (const m of metrics) if (m.hitWithAi !== undefined && m.hitWithAi === m.hit) delete m.hitWithAi;

  return { schema: 'traceloop/bench@1', generatedAt: now.toISOString(), metrics, cases, ai };
}

export function renderBench(result: BenchResult): string {
  const rows = result.metrics.map((m) => [
    m.name,
    m.value + (m.hitWithAi !== undefined ? ` (with AI: ${m.hitWithAi} of ${m.of})` : ''),
    m.target,
    m.pass ? 'met' : 'MISSED',
  ]);
  const head = ['Metric', 'Result', 'Target', ''];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join('  ');
  const misses = result.cases.filter((c) => !c.ok);
  return [
    'TraceLoop benchmark (labels written before the detectors)',
    '',
    line(head),
    line(widths.map((w) => '-'.repeat(w))),
    ...rows.map(line),
    '',
    misses.length === 0 ? 'Every labelled case matched.' : `Misses (${misses.length}):`,
    ...misses.map((c) => `  ${c.metric.padEnd(10)} ${c.id}: expected ${c.expected}, got ${c.got}`),
  ].join('\n');
}

export function renderBenchMarkdown(result: BenchResult): string {
  const out = ['| Metric | Result | Target | |', '|---|---|---|---|'];
  for (const m of result.metrics) {
    out.push(`| ${m.name} | ${m.value}${m.hitWithAi !== undefined ? ` (with AI: ${m.hitWithAi} of ${m.of})` : ''} | ${m.target} | ${m.pass ? '✅ met' : '❌ missed'} |`);
  }
  const misses = result.cases.filter((c) => !c.ok);
  if (misses.length > 0) {
    out.push('', '**Misses**', '');
    for (const c of misses) out.push(`- ${c.metric} · ${c.id}: expected ${c.expected}, got ${c.got}`);
  }
  return out.join('\n');
}
