// Semantic drift: did a promise change meaning since its tests were written?
//
// Spacing, case, punctuation and a fixed typo are harmless. Anything else is a
// real change, named by its meaning words ("5 → 3", added "not"), and the linked
// tests are searched for lines that still hold the old value.

import { canonicalValue, canonicalWords, editDistance, extractMeaning, sameMeaning, words } from './meaning.js';
import type { DriftChange, DriftResult, MeaningKind, MeaningToken } from './types.js';

export interface WordingComparison {
  state: 'unchanged' | 'harmless' | 'changed';
  changes: DriftChange[];
  /** Literal values a stale test could still hold. */
  oldValues: string[];
}

/** Compare two lists as multisets by `key`, returning the original items left over on each side. */
function multisetDiff<T>(a: T[], b: T[], key: (x: T) => string = String): { removed: T[]; added: T[] } {
  const rest = [...b];
  const removed: T[] = [];
  for (const x of a) {
    const i = rest.findIndex((y) => key(y) === key(x));
    if (i === -1) removed.push(x);
    else rest.splice(i, 1);
  }
  return { removed, added: rest };
}

const tokensOf = (tokens: MeaningToken[], kind: MeaningKind) => tokens.filter((t) => t.kind === kind);
const valuesOf = (tokens: MeaningToken[], kind: MeaningKind) => tokensOf(tokens, kind).map((t) => t.value);

// A prefix that turns a word into its opposite: lock → unlock, valid → invalid.
const NEGATING_PREFIXES = ['un', 'in', 'im', 'il', 'ir', 'dis', 'non', 'de', 'anti', 'mis'];
// Prefix swaps that flip meaning: increase/decrease, include/exclude, encrypt/decrypt, minimum/maximum.
const OPPOSED_PREFIXES: [string, string][] = [
  ['in', 'de'], ['in', 'ex'], ['im', 'ex'], ['en', 'de'], ['en', 'un'], ['as', 'des'], ['min', 'max'], ['up', 'down'], ['in', 'out'], ['ac', 'ex'], ['at', 'de'], ['inter', 'exter'],
];
// Real words one or two letters apart with different meanings.
const CONFUSABLE = new Set(['accept|except', 'affect|effect', 'lose|loose', 'lose|lost', 'than|then', 'add|odd', 'allow|allot', 'all|any', 'now|not', 'new|now', 'from|form', 'show|shown', 'least|last', 'later|latter', 'public|private', 'read|ready', 'send|sent', 'open|opened', 'quiet|quite', 'whole|hole', 'start|stop', 'sort|short', 'enable|unable', 'ascending|descending', 'ascend|descend']);

function opposite(a: string, b: string): boolean {
  if (CONFUSABLE.has(`${a}|${b}`) || CONFUSABLE.has(`${b}|${a}`)) return true;
  for (const p of NEGATING_PREFIXES) if (a === p + b || b === p + a) return true;
  // Strip the shared ending and compare what is left.
  let k = 0;
  while (k < a.length && k < b.length && a[a.length - 1 - k] === b[b.length - 1 - k]) k++;
  const pa = a.slice(0, a.length - k);
  const pb = b.slice(0, b.length - k);
  return k >= 3 && OPPOSED_PREFIXES.some(([x, y]) => (pa === x && pb === y) || (pa === y && pb === x));
}

/** One misspelled word: close enough to be a slip of the keyboard and not a different real word. */
export function isTypoPair(a: string, b: string): boolean {
  if (!/^[a-z]{3,}$/.test(a) || !/^[a-z]{3,}$/.test(b)) return false;
  if (opposite(a, b)) return false;
  const d = editDistance(a, b);
  const shorter = Math.min(a.length, b.length);
  // Short words have many real neighbours (min/max, lock/lack): only one slip allowed, and only from 4 letters.
  return shorter >= 7 ? d <= 2 : shorter >= 4 ? d <= 1 : false;
}

/** Up to three fixed (or introduced) typos, nothing else. */
function isTypoFix(before: string[], after: string[]): boolean {
  if (before.length !== after.length) return false;
  const diffs = before.map((w, i) => [w, after[i]!] as const).filter(([a, b]) => a !== b);
  return diffs.length >= 1 && diffs.length <= 3 && diffs.every(([a, b]) => isTypoPair(a, b));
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
  if (sameMeaning(mb, ma)) {
    // "five" → "5", "at most" → "no more than", "can't" → "cannot", "sign in" → "sign-in", "mins" → "minutes".
    const cb = canonicalWords(before);
    const ca = canonicalWords(after);
    const joined = (w: string[]) => w.join('').replace(/-/g, '');
    if (cb.join(' ') === ca.join(' ') || joined(cb) === joined(ca)) return { state: 'harmless', changes: [], oldValues: [] };
    if (isTypoFix(cb, ca)) return { state: 'harmless', changes: [], oldValues: [] };
  }

  const changes: DriftChange[] = [];
  const oldValues = new Set<string>();
  const pair = (kind: MeaningKind, fmt: (v: string) => string = (v) => v) => {
    const diff = multisetDiff(tokensOf(mb, kind), tokensOf(ma, kind), canonicalValue);
    const removed = diff.removed.map((t) => t.value);
    const added = diff.added.map((t) => t.value);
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
