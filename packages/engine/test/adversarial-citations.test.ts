// Adversarial cases for the AI citation check (REQ-3.6): a citation must land on
// a real assertion inside a test linked to the same promise. Multi-line
// assertions, ranges, path spellings and citations into the wrong test.

import { describe, expect, test } from 'vitest';
import { checkCitations, parseAnswer, runCheck, type AiAnswer } from '../src/index.js';

const REQS = `## REQ-1 Login
- REQ-1.1 WHEN a user fails 5 times, THE SYSTEM SHALL lock the account and show "Account locked".
- REQ-1.2 WHEN a locked account signs in, THE SYSTEM SHALL refuse it.
`;
const TESTS = [
  "test('REQ-1.1 locks after 5 failures', () => {", //       1
  '  const auth = setup();', //                                2
  '  for (let i = 0; i < 5; i++) auth.fail();', //             3
  '  expect(auth.signIn()).toEqual({', //                      4
  '    status: 423,', //                                       5
  "    message: 'Account locked',", //                         6
  '  });', //                                                  7
  '  const after = auth.state();', //                          8
  "  expect(after).toBe('locked');", //                        9
  '  expect(after).toBe(after);', //                           10 (trivial)
  '});', //                                                    11
  "test('REQ-1.2 locked account is refused', () => {", //      12
  '  expect(signIn(locked).status).toBe(423);', //             13
  '});', //                                                    14
].join('\n');
const JUNIT = `<testsuites><testsuite name="test/login.test.ts">
<testcase classname="test/login.test.ts" name="REQ-1.1 locks after 5 failures"/>
<testcase classname="test/login.test.ts" name="REQ-1.2 locked account is refused"/>
</testsuite></testsuites>`;

const report = runCheck({
  requirements: { path: 'requirements.md', text: REQS },
  junit: [{ path: 'junit.xml', text: JUNIT }],
  readFile: (p) => (p === 'test/login.test.ts' ? TESTS : undefined),
});
const c11 = report.criteria.find((c) => c.id === 'REQ-1.1')!;

const answer = (...citations: { file: string; line: number; endLine?: number }[]): AiAnswer => ({
  summary: '',
  clauses: [{ clause: 'shows "Account locked"', checked: 'yes', citations, note: '' }],
});
const verdict = (...citations: { file: string; line: number; endLine?: number }[]) => {
  const r = checkCitations(answer(...citations), c11);
  return r.ok ? 'ok' : r.problems[0];
};

describe('adversarial: AI citations', () => {
  test('REQ-3.6 any line of a multi-line assertion checks out, including the line holding the value', () => {
    expect(verdict({ file: 'test/login.test.ts', line: 4 })).toBe('ok');
    expect(verdict({ file: 'test/login.test.ts', line: 6 })).toBe('ok');
    expect(verdict({ file: 'test/login.test.ts', line: 7 })).toBe('ok');
  });

  test('REQ-3.6 a line just after a one-line assertion is not an assertion', () => {
    // The old rule accepted anything up to two lines after an assertion start.
    expect(verdict({ file: 'test/login.test.ts', line: 8 })).toBe('test/login.test.ts:8 is not an assertion');
  });

  test('REQ-3.6 a trivial assertion cannot be cited as proof', () => {
    expect(verdict({ file: 'test/login.test.ts', line: 10 })).toBe('test/login.test.ts:10 is not an assertion');
  });

  test('REQ-3.6 a range must lie wholly inside assertions', () => {
    expect(verdict({ file: 'test/login.test.ts', line: 4, endLine: 7 })).toBe('ok');
    expect(verdict({ file: 'test/login.test.ts', line: 4, endLine: 9 })).toBe('test/login.test.ts:4-9 is not all an assertion');
    expect(verdict({ file: 'test/login.test.ts', line: 7, endLine: 4 })).toBe('test/login.test.ts:7-4 is not a valid line range');
  });

  test('REQ-3.6 a citation into a test linked to a different promise does not count', () => {
    expect(verdict({ file: 'test/login.test.ts', line: 13 })).toBe('test/login.test.ts:13 is not inside a linked test');
  });

  test('REQ-3.6 path spellings of the same file are accepted; other files are not', () => {
    expect(verdict({ file: './test/login.test.ts', line: 9 })).toBe('ok');
    expect(verdict({ file: 'test\\login.test.ts', line: 9 })).toBe('ok');
    expect(verdict({ file: 'test/other.test.ts', line: 9 })).toBe('test/other.test.ts:9 is not inside a linked test');
  });

  test('REQ-3.6 parseAnswer keeps a cited range and drops a malformed one', () => {
    const a = parseAnswer(JSON.stringify({ summary: '', clauses: [{ clause: 'x', checked: 'yes', note: '', citations: [{ file: 'a.ts', line: 4, endLine: 7 }, { file: 'a.ts', line: 9, endLine: 'x' }] }] }));
    expect(a.clauses[0]!.citations).toEqual([{ file: 'a.ts', line: 4, endLine: 7 }, { file: 'a.ts', line: 9 }]);
  });
});
