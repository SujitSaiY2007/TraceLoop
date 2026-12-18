// Evidence graph (REQ-5.1) and coverage-overlap link suggestions (REQ-5.2).

import { words } from './meaning.js';
import type { MutationData } from './mutation.js';
import { isCrash } from './mutation.js';
import type { CriterionResult, EvidenceGraph, GraphEdge, GraphNode, LinkSuggestion, Report, TestResult } from './types.js';

/** requirement → criterion → test → result, criterion → code lines, criterion → evidence. */
export function buildGraph(requirements: Report['requirements'], criteria: CriterionResult[]): EvidenceGraph {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const node = (n: GraphNode) => {
    if (!nodes.has(n.id)) nodes.set(n.id, n);
  };
  const byId = new Map(criteria.map((c) => [c.id, c]));
  for (const r of requirements) {
    node({ id: `req:${r.id}`, type: 'requirement', label: `${r.id} ${r.title}` });
    for (const cid of r.criteria) {
      const c = byId.get(cid);
      if (!c) continue;
      const cn = `crit:${c.id}`;
      node({ id: cn, type: 'criterion', label: c.id, status: c.status, data: { text: c.text } });
      edges.push({ from: `req:${r.id}`, to: cn, type: 'has' });
      for (const t of c.tests) {
        const tn = `test:${t.key}`;
        node({ id: tn, type: 'test', label: t.name, data: { ...(t.file ? { file: t.file } : {}), ...(t.startLine ? { line: t.startLine } : {}) } });
        edges.push({ from: cn, to: tn, type: 'proved-by' });
        const rn = `result:${t.key}`;
        node({ id: rn, type: 'result', label: t.outcome, data: { outcome: t.outcome } });
        edges.push({ from: tn, to: rn, type: 'result' });
      }
      for (const range of c.code) {
        if (range.lines.length === 0) continue;
        const label = `${range.file}:${range.lines[0]}-${range.lines[range.lines.length - 1]}`;
        const kn = `code:${label}`;
        node({ id: kn, type: 'code', label, data: { file: range.file, lines: range.lines } });
        for (const t of c.tests) edges.push({ from: `test:${t.key}`, to: kn, type: 'runs' });
        if (c.tests.length === 0) edges.push({ from: cn, to: kn, type: 'runs' });
      }
      c.evidence.forEach((e, i) => {
        if (e.severity !== 'problem' && e.kind !== 'mutants-killed' && e.kind !== 'drift-cleared') return;
        const en = `ev:${c.id}:${i}`;
        node({ id: en, type: 'evidence', label: e.message, data: { kind: e.kind, severity: e.severity, deterministic: e.deterministic, ...(e.at ? { at: e.at } : {}) } });
        edges.push({ from: cn, to: en, type: 'evidence' });
      });
    }
  }
  return { nodes: [...nodes.values()], edges };
}

/**
 * Suggest which criterion an untagged test proves, from the code both check.
 * A mutant that a test kills is a piece of behaviour it checks. Each mutant is
 * weighted by how rare it is (killed by few tests = more telling), and the
 * score is the weighted cosine overlap between what the untagged test kills
 * and what each criterion's tests kill. Title words only break ties.
 */
export function suggestLinks(mutation: MutationData | undefined, unlinked: TestResult[], criteria: CriterionResult[], minScore = 0.25): LinkSuggestion[] {
  if (!mutation || unlinked.length === 0) return [];
  const informative = mutation.mutants.filter((m) => m.status === 'killed' && !isCrash(m));
  const allTests = new Set(mutation.mutants.flatMap((m) => m.coveredBy));
  const n = Math.max(allTests.size, 2);
  const weight = new Map(informative.map((m) => [m.id, Math.log(1 + n / Math.max(1, m.killedBy.length))]));
  const killedBy = (keys: Set<string>) => new Set(informative.filter((m) => m.killedBy.some((k) => keys.has(k))).map((m) => m.id));
  const lineOf = new Map(mutation.mutants.map((m) => [m.id, `${m.file}:${m.start.line}`]));

  const critSets = criteria
    .filter((c) => c.tests.length > 0)
    .map((c) => ({ c, kills: killedBy(new Set(c.tests.map((t) => t.key))), titleWords: new Set(words(c.text)) }));

  const out: LinkSuggestion[] = [];
  for (const test of unlinked) {
    const mine = killedBy(new Set([test.key]));
    if (mine.size === 0) continue;
    const testWords = new Set(words(test.name));
    const scored = critSets
      .map(({ c, kills, titleWords }) => {
        let inter = 0;
        let wMine = 0;
        let wCrit = 0;
        const shared = new Set<string>();
        for (const id of new Set([...mine, ...kills])) {
          const w = weight.get(id) ?? 0;
          if (mine.has(id)) wMine += w;
          if (kills.has(id)) wCrit += w;
          if (mine.has(id) && kills.has(id)) {
            inter += w;
            shared.add(lineOf.get(id)!);
          }
        }
        const title = [...testWords].filter((w) => titleWords.has(w)).length / Math.max(1, testWords.size);
        return { c, score: wMine === 0 || wCrit === 0 ? 0 : inter / Math.sqrt(wMine * wCrit), shared: shared.size, title };
      })
      .filter((s) => s.score >= minScore)
      .sort((a, b) => b.score + 0.05 * b.title - (a.score + 0.05 * a.title));
    for (const s of scored.slice(0, 2)) {
      out.push({ test: test.name, ...(test.file ? { testFile: test.file } : {}), criterion: s.c.id, overlap: Math.round(s.score * 100) / 100, sharedLines: s.shared, basis: 'coverage' });
    }
    // Promises with no tests yet have no kills to compare with, so coverage can never point at
    // them, yet they are where a link matters most. Use the promise's own value instead.
    const taken = new Set(scored.slice(0, 2).map((s) => s.c.id));
    const killed = informative.filter((m) => m.killedBy.includes(test.key));
    const nameStems = stems(test.name);
    const literal = criteria
      .filter((c) => c.tests.length === 0 && !taken.has(c.id))
      .map((c) => {
        const values = c.meaning.filter((t) => t.kind === 'quoted' || (t.kind === 'number' && t.value.length >= 2)).map((t) => t.value);
        const hit = values.find((v) => {
          // The value itself, or a constant that holds it (const MAX_TITLE_LENGTH = 80).
          const names = [escapeRe(v), ...constantsHolding(v, mutation.sources ?? {})];
          return killed.some((m) => names.some((n) => new RegExp(`(?<![\\w.])${n}(?![\\w])`).test(m.original)));
        });
        const crit = stems(c.text);
        const share = nameStems.size === 0 ? 0 : [...nameStems].filter((w) => crit.has(w)).length / nameStems.size;
        return { c, hit, share, score: (hit ? 0.5 : 0) + 0.5 * share };
      })
      .filter((x) => x.hit !== undefined && x.share >= 0.2)
      .sort((a, b) => b.score - a.score);
    const best = literal[0];
    if (best && !(literal[1] && literal[1].score === best.score)) {
      out.push({
        test: test.name,
        ...(test.file ? { testFile: test.file } : {}),
        criterion: best.c.id,
        overlap: Math.round(best.score * 100) / 100,
        sharedLines: 0,
        basis: 'literal',
        literal: best.hit!,
      });
    }
  }
  return out;
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Names of constants whose value is `value`: const MAX = 80, LIMIT: 80, MESSAGE = 'Not enough stock'. */
export function constantsHolding(value: string, sources: Record<string, string>): string[] {
  const lit = /^\d+(\.\d+)?$/.test(value) ? escapeRe(value) : `['"\`]${escapeRe(value)}['"\`]`;
  const re = new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*(?::\\s*[\\w<>\\[\\]]+\\s*)?[=:]\\s*${lit}(?![\\w.])`, 'g');
  const out = new Set<string>();
  for (const text of Object.values(sources)) for (const m of text.matchAll(re)) out.add(m[1]!);
  return [...out];
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'by', 'is', 'are', 'be', 'it', 'its', 'as', 'at', 'when', 'then', 'that', 'this', 'system', 'shall', 'should', 'must', 'user', 'from', 'into', 'than']);

/** Content words, crudely stemmed, so "adding" meets "adds" and "rejected" meets "reject". */
export function stems(text: string): Set<string> {
  return new Set(
    words(text)
      .filter((w) => /^[a-z]{3,}$/.test(w) && !STOP.has(w))
      .map((w) => w.replace(/(ing|ed|es|s)$/, '').replace(/(.)\1$/, '$1')),
  );
}
