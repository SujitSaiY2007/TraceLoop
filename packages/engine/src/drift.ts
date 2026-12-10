// Semantic drift: did a promise change meaning since its tests were written?
//
// Spacing, case, punctuation and a fixed typo are harmless. Anything else is a
// real change, named by its meaning words ("5 → 3", added "not"), and the linked
// tests are searched for lines that still hold the old value.

import { editDistance, extractMeaning, sameMeaning, words } from './meaning.js';
import type { DriftChange, DriftResult, MeaningKind, MeaningToken } from './types.js';

export interface WordingComparison {
  state: 'unchanged' | 'harmless' | 'changed';
  changes: DriftChange[];
  /** Literal values a stale test could still hold. */
  oldValues: string[];
}

function multisetDiff(a: string[], b: string[]): { removed: string[]; added: string[] } {
  const rest = [...b];
  const removed: string[] = [];
  for (const x of a) {
    const i = rest.indexOf(x);
    if (i === -1) removed.push(x);
    else rest.splice(i, 1);
  }
  return { removed, added: rest };
}

const valuesOf = (tokens: MeaningToken[], kind: MeaningKind) => tokens.filter((t) => t.kind === kind).map((t) => t.value);

function isTypoFix(before: string[], after: string[]): boolean {
  if (before.length !== after.length) return false;
  const diffs = before.map((w, i) => [w, after[i]!] as const).filter(([a, b]) => a !== b);
  if (diffs.length !== 1) return false;
  const [a, b] = diffs[0]!;
  return /^[a-z]{3,}$/.test(a) && /^[a-z]{3,}$/.test(b) && editDistance(a, b) <= 2;
}

/** Name a change that touches no meaning word, from the words between the common prefix and suffix. */
function wordingChange(before: string[], after: string[]): string {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (q < before.length - p && q < after.length - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  const removed = before.slice(p, before.length - q).join(' ');
  const added = after.slice(p, after.length - q).join(' ');
  if (removed === '') return `new wording "${added}"`;
  if (added === '') return `removed wording "${removed}"`;
  return `"${removed}" → "${added}"`;
}

export function compareWording(before: string, after: string): WordingComparison {
  if (before === after) return { state: 'unchanged', changes: [], oldValues: [] };
  const wb = words(before);
  const wa = words(after);
  const mb = extractMeaning(before);
  const ma = extractMeaning(after);
  if (wb.join(' ') === wa.join(' ')) return { state: 'harmless', changes: [], oldValues: [] };
  if (sameMeaning(mb, ma) && isTypoFix(wb, wa)) return { state: 'harmless', changes: [], oldValues: [] };

  const changes: DriftChange[] = [];
  const oldValues = new Set<string>();
  const pair = (kind: MeaningKind, fmt: (v: string) => string = (v) => v) => {
    const { removed, added } = multisetDiff(valuesOf(mb, kind), valuesOf(ma, kind));
    const len = Math.max(removed.length, added.length);
    for (let k = 0; k < len; k++) {
      const r = removed[k];
      const a = added[k];
      const change: DriftChange = { kind, label: '' };
      if (r !== undefined) change.before = r;
      if (a !== undefined) change.after = a;
      change.label = r !== undefined && a !== undefined ? `${fmt(r)} → ${fmt(a)}` : r !== undefined ? `removed ${fmt(r)}` : `added ${fmt(a!)}`;
      changes.push(change);
    }
    return removed;
  };

  for (const v of pair('number')) oldValues.add(v);
  for (const v of pair('unit')) oldValues.add(v);
  for (const v of pair('quoted', (v) => `"${v}"`)) oldValues.add(v);
  pair('negation', (v) => `"${v}"`);
  pair('modal', (v) => v);
  const comparatorRemoved = pair('comparator', (v) => v);
  pair('condition', (v) => `"${v}"`);
  // A comparator change keeps the number but moves the boundary: tests on that number are stale.
  if (comparatorRemoved.length > 0) for (const v of valuesOf(ma, 'number')) oldValues.add(v);

  if (changes.length === 0) changes.push({ kind: 'wording', label: wordingChange(wb, wa) });
  return { state: 'changed', changes, oldValues: [...oldValues] };
}

const UNIT_PATTERNS: Record<string, string> = {
  millisecond: 'ms|millisecond', second: 'second|sec\\b', minute: 'minute|min\\b|mins\\b', hour: 'hour|hr\\b',
  day: 'day', week: 'week', month: 'month', year: 'year', character: 'char', item: 'item', attempt: 'attempt',
  time: 'times', percent: '%|percent',
};

export function valuePattern(value: string): RegExp {
  if (/^\d+(\.\d+)?$/.test(value)) return new RegExp(`(?<![\\w.])${value.replace('.', '\\.')}(?![\\w])`);
  const unit = UNIT_PATTERNS[value];
  if (unit) return new RegExp(unit, 'i');
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

export interface TestSource {
  file: string;
  startLine: number;
  endLine: number;
  lines: string[];
  assertionLines: number[];
}

/** Lines in the linked tests that still hold an old value (or, with none, still assert the old meaning). */
export function findStaleLines(sources: TestSource[], oldValues: string[]): DriftResult['staleLines'] {
  const out: DriftResult['staleLines'] = [];
  for (const src of sources) {
    const body: DriftResult['staleLines'] = [];
    for (let n = src.startLine; n <= src.endLine; n++) {
      const text = src.lines[n - 1] ?? '';
      if (/^\s*\/\//.test(text)) continue;
      if (oldValues.length === 0) {
        if (src.assertionLines.includes(n)) body.push({ file: src.file, line: n, text: text.trim(), value: 'asserts the old meaning' });
        continue;
      }
      const hit = oldValues.find((v) => valuePattern(v).test(text));
      if (hit !== undefined) body.push({ file: src.file, line: n, text: text.trim(), value: hit });
    }
    // Lines in the body first, the test's own title line last.
    body.sort((a, b) => Number(a.line === src.startLine) - Number(b.line === src.startLine) || a.line - b.line);
    out.push(...body);
  }
  return out;
}
