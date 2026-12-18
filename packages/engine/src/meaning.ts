// Meaning words: the parts of a criterion that carry its meaning. Drift compares
// these, so "5 → 3" or an added "not" is caught while spacing and case are not.

import type { MeaningKind, MeaningToken } from './types.js';

const UNIT_WORDS: Record<string, string> = {
  ms: 'millisecond', millisecond: 'millisecond', milliseconds: 'millisecond',
  s: 'second', sec: 'second', secs: 'second', second: 'second', seconds: 'second',
  min: 'minute', mins: 'minute', minute: 'minute', minutes: 'minute',
  h: 'hour', hr: 'hour', hrs: 'hour', hour: 'hour', hours: 'hour',
  day: 'day', days: 'day', week: 'week', weeks: 'week', month: 'month', months: 'month', year: 'year', years: 'year',
  character: 'character', characters: 'character', char: 'character', chars: 'character',
  item: 'item', items: 'item', attempt: 'attempt', attempts: 'attempt', time: 'time', times: 'time',
  byte: 'byte', bytes: 'byte', kb: 'kilobyte', mb: 'megabyte', gb: 'gigabyte',
  '%': 'percent', percent: 'percent', rs: 'rupee', rupee: 'rupee', rupees: 'rupee', paise: 'paise',
  cent: 'cent', cents: 'cent', dollar: 'dollar', dollars: 'dollar',
  user: 'user', users: 'user', request: 'request', requests: 'request', line: 'line', lines: 'line',
  word: 'word', words: 'word', page: 'page', pages: 'page', row: 'row', rows: 'row',
  km: 'kilometre', m: 'metre', metre: 'metre', metres: 'metre', meter: 'metre', meters: 'metre',
};

const COMPARATORS = [
  'not more than', 'not less than', 'not fewer than', 'no more than', 'no less than', 'no fewer than', 'more than', 'less than', 'fewer than', 'greater than',
  'longer than', 'shorter than', 'older than', 'newer than', 'at least', 'at most', 'up to', 'or more',
  'or less', 'or fewer', 'equal to', 'exactly', 'within', 'above', 'below', 'over', 'under', 'before', 'after',
];
const NEGATIONS = ['not', 'no', 'never', 'without', 'cannot', "can't", "won't", "don't", 'nor', 'none', 'neither'];
const MODALS = ['shall', 'should', 'must', 'may', 'will', 'can', 'might', 'could'];
const CONDITIONS = ['when', 'while', 'where', 'if', 'unless', 'until', 'except', 'only', 'once'];

/** Criterion IDs inside wording (like "REQ-4.1") are names, not numbers. */
export const ID_IN_TEXT = /\b[A-Za-z][A-Za-z0-9]*[-_]\d+(?:[._]\d+)+\b/g;
const QUOTED = /"([^"]+)"|“([^”]+)”|`([^`]+)`/g;

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMPARATOR_RE = new RegExp(`\\b(${COMPARATORS.map(escapeRe).join('|')})\\b`, 'gi');
const NEGATION_RE = new RegExp(`(?<![\\w'])(${NEGATIONS.map(escapeRe).join('|')})(?![\\w'])`, 'gi');
const MODAL_RE = new RegExp(`\\b(${MODALS.join('|')})\\b`, 'gi');
const CONDITION_RE = new RegExp(`\\b(${CONDITIONS.join('|')})\\b`, 'gi');
const NUMBER_RE = /(?<![\w.])(\d+(?:[.,]\d+)*)(?:\s*(%|[A-Za-z]+))?/g;

// Phrasings that mean the same limit. Drift compares these canonical forms, so
// "at most 5" → "no more than 5" is harmless while "more than 5" → "at least 5" is not.
const COMPARATOR_CANON: Record<string, string> = {
  'no more than': 'at most', 'not more than': 'at most', 'up to': 'at most', 'or less': 'at most', 'or fewer': 'at most',
  'no less than': 'at least', 'not less than': 'at least', 'no fewer than': 'at least', 'not fewer than': 'at least', 'or more': 'at least',
  'greater than': 'more than', 'above': 'more than', 'over': 'more than', 'longer than': 'more than',
  'fewer than': 'less than', 'below': 'less than', 'under': 'less than', 'shorter than': 'less than',
};
const MODAL_CANON: Record<string, string> = { shall: 'must' };
const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18',
  nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80', ninety: '90',
};
const CONTRACTIONS: [RegExp, string][] = [
  [/\bcan(?:'|’)t\b/gi, 'cannot'], [/\bcan not\b/gi, 'cannot'], [/\bwon(?:'|’)t\b/gi, 'will not'], [/\b(\w+)n(?:'|’)t\b/gi, '$1 not'],
];

/** Same meaning, one spelling: contractions expanded and number words as digits ("five" → "5"). */
export function canonicalText(text: string): string {
  let t = text;
  for (const [re, to] of CONTRACTIONS) t = t.replace(re, to);
  return t.replace(new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi'), (m) => NUMBER_WORDS[m.toLowerCase()]!);
}

/** The value a meaning word is compared by: "no more than" and "at most" compare equal. */
export function canonicalValue(token: MeaningToken): string {
  if (token.kind === 'comparator') return COMPARATOR_CANON[token.value] ?? token.value;
  if (token.kind === 'modal') return MODAL_CANON[token.value] ?? token.value;
  return token.value;
}

/** Words for deciding whether an edit is harmless: canonical numbers, units, modals and limit phrasings. */
export function canonicalWords(text: string): string[] {
  let t = normaliseWording(canonicalText(text).replace(ID_IN_TEXT, ' '));
  for (const phrase of Object.keys(COMPARATOR_CANON).sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`\\b${phrase}\\b`, 'g'), COMPARATOR_CANON[phrase]!);
  }
  return t
    .split(' ')
    .filter(Boolean)
    .map((w) => MODAL_CANON[w] ?? (/^\d{1,3}(,\d{3})+$/.test(w) ? w.replace(/,/g, '') : (UNIT_WORDS[w] && w.length > 2 ? UNIT_WORDS[w]! : w)));
}

export interface ExtractedMeaning {
  tokens: MeaningToken[];
  /** The wording with quotes, IDs and comparators masked, used for word diffs. */
  masked: string;
}

function mask(text: string, re: RegExp): string {
  return text.replace(re, (m) => ' '.repeat(m.length));
}

/** Extract the meaning words of a criterion's wording. */
export function extractMeaning(text: string): MeaningToken[] {
  const tokens: MeaningToken[] = [];
  const push = (kind: MeaningKind, value: string) => tokens.push({ kind, value });

  let rest = canonicalText(text).replace(ID_IN_TEXT, (m) => ' '.repeat(m.length));
  rest = rest.replace(QUOTED, (m, a, b, c) => {
    push('quoted', String(a ?? b ?? c));
    return ' '.repeat(m.length);
  });
  rest = rest.replace(COMPARATOR_RE, (m) => {
    push('comparator', m.toLowerCase().replace(/\s+/g, ' '));
    return ' '.repeat(m.length);
  });
  for (const m of rest.matchAll(NEGATION_RE)) push('negation', m[1]!.toLowerCase());
  rest = mask(rest, NEGATION_RE);
  for (const m of rest.matchAll(MODAL_RE)) push('modal', m[1]!.toLowerCase());
  for (const m of rest.matchAll(CONDITION_RE)) push('condition', m[1]!.toLowerCase());
  for (const m of rest.matchAll(NUMBER_RE)) {
    push('number', m[1]!.replace(/,/g, ''));
    const unit = m[2] ? UNIT_WORDS[m[2].toLowerCase()] : undefined;
    if (unit) push('unit', unit);
  }
  // Units written without a number ("per minute", "in hours") still carry meaning.
  for (const m of rest.matchAll(/\b(per|in|every)\s+([A-Za-z]+)/gi)) {
    const unit = UNIT_WORDS[m[2]!.toLowerCase()];
    if (unit) push('unit', unit);
  }
  return tokens;
}

/** A stable sort key, so two token lists compare as multisets. */
export function meaningKey(token: MeaningToken): string {
  return `${token.kind}:${canonicalValue(token)}`;
}

export function sameMeaning(a: MeaningToken[], b: MeaningToken[]): boolean {
  const ka = a.map(meaningKey).sort();
  const kb = b.map(meaningKey).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}

/** Lower case, no punctuation (except inside numbers), single spaces. */
export function normaliseWording(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/(?<!\d)[.,](?!\d)|[;:!?()[\]{}*_~"'`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function words(text: string): string[] {
  const norm = normaliseWording(text);
  return norm === '' ? [] : norm.split(' ');
}

/** Damerau-Levenshtein distance (optimal string alignment), for typo fixes. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = best;
    }
  }
  return d[a.length]![b.length]!;
}
