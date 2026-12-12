// Links tests to criteria by the IDs in their names (ADR 0003).

import { findIds } from './ids.js';
import { idPrefixes } from './parseRequirements.js';
import type { RequirementsDoc, TestResult } from './types.js';

export interface MatchResult {
  /** Criterion ID → tests that name it. */
  byCriterion: Map<string, TestResult[]>;
  /** Test key → criterion IDs it names. */
  byTest: Map<string, string[]>;
  /** Tests that name no known criterion. */
  unlinked: TestResult[];
  /** IDs found in test names that are not in requirements.md (typos or deleted promises). */
  unknownIds: { id: string; test: string }[];
}

export function matchTests(doc: RequirementsDoc, tests: TestResult[]): MatchResult {
  const known = new Set(doc.criteria.map((c) => c.id));
  const prefixes = idPrefixes(doc);
  const byCriterion = new Map<string, TestResult[]>(doc.criteria.map((c) => [c.id, []]));
  const byTest = new Map<string, string[]>();
  const unlinked: TestResult[] = [];
  const unknownIds: { id: string; test: string }[] = [];

  // Any ID-shaped token with a known prefix, used to report IDs that match nothing.
  const allIds = (text: string) => {
    const re = new RegExp(`(?:(?<![A-Za-z0-9])|(?<=[Tt]est))(${[...prefixes].join('|')})[-_](\\d+(?:[._]\\d+)+)(?![0-9])`, 'gi');
    return [...text.matchAll(re)].map((m) => `${m[1]!.toUpperCase()}-${m[2]!.replace(/_/g, '.')}`);
  };

  for (const test of tests) {
    const haystack = `${test.classname} ${test.name}`;
    const ids = findIds(haystack, prefixes, known);
    if (ids.length === 0) {
      unlinked.push(test);
      if (prefixes.size > 0) {
        for (const id of allIds(haystack)) unknownIds.push({ id, test: test.name });
      }
      continue;
    }
    byTest.set(test.key, ids);
    for (const id of ids) byCriterion.get(id)!.push(test);
  }
  return { byCriterion, byTest, unlinked, unknownIds };
}
