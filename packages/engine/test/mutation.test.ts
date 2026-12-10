import { describe, expect, test } from 'vitest';
import { readMutation, runCheck, type Changes } from '../src/index.js';

// src/login.ts as Stryker saw it.
const SOURCE = [
  'export function signIn(acct, pw) {', //                     1
  "  if (acct.locked) return { status: 423, message: 'Account locked' };", // 2
  '  if (acct.failures >= 5) acct.locked = true;', //              3
  '  log(acct);', //                                               4
  '  return { status: 200 };', //                                  5
  '}', //                                                          6
].join('\n');

const at = (line: number, startCol: number, endCol: number) => ({ start: { line, column: startCol }, end: { line, column: endCol } });

function report(extra: { mutants?: unknown[] } = {}) {
  return JSON.stringify({
    schemaVersion: '1.0',
    files: {
      'src/login.ts': {
        language: 'typescript',
        source: SOURCE,
        mutants: extra.mutants ?? [
          // Lockout message: REQ-1.2 checks the status (kills the object mutant) but never the text.
          { id: '1', mutatorName: 'ObjectLiteral', replacement: '{}', status: 'Killed', location: at(2, 26, 70), coveredBy: ['t2'], killedBy: ['t2'] },
          { id: '2', mutatorName: 'StringLiteral', replacement: '""', status: 'Survived', location: at(2, 51, 67), coveredBy: ['t2'] },
          // Boundary: >= 5 is checked by REQ-1.1 (kills "true") but > 5 survives.
          { id: '3', mutatorName: 'ConditionalExpression', replacement: 'true', status: 'Killed', location: at(3, 7, 25), coveredBy: ['t1', 't2'], killedBy: ['t1'] },
          { id: '4', mutatorName: 'EqualityOperator', replacement: 'acct.failures > 5', status: 'Survived', location: at(3, 7, 25), coveredBy: ['t1', 't2'] },
          // Logging that every test only passes through.
          { id: '5', mutatorName: 'CallExpression', replacement: ';', status: 'Survived', location: at(4, 3, 13), coveredBy: ['t1', 't2', 't3'] },
          // A crash mutant: breaks every test that runs it, so it says nothing about any one promise.
          { id: '6', mutatorName: 'ObjectLiteral', replacement: '{}', status: 'Killed', location: at(5, 10, 25), coveredBy: ['t1', 't2'], killedBy: ['t1', 't2'] },
        ],
      },
    },
    testFiles: {
      'test/login.test.ts': {
        tests: [
          { id: 't1', name: 'REQ-1.1 locks after 5 failures' },
          { id: 't2', name: 'REQ-1.2 locked account is refused' },
          { id: 't3', name: 'REQ-1.3 sign in is logged' },
        ],
      },
    },
  });
}

const REQS = `## REQ-1 Login
- REQ-1.1 WHEN a user fails 5 times, THE SYSTEM SHALL lock the account.
- REQ-1.2 WHEN a locked account signs in, THE SYSTEM SHALL refuse with "Account locked".
- REQ-1.3 WHEN a user signs in, THE SYSTEM SHALL log it.
`;
const TESTS = `test('REQ-1.1 locks after 5 failures', () => { expect(lock(5)).toBe(true); });
test('REQ-1.2 locked account is refused', () => { expect(signIn(locked).status).toBe(423); });
test('REQ-1.3 sign in is logged', () => { expect(log).toHaveBeenCalledWith(acct); });
`;
const JUNIT = `<testsuites><testsuite name="test/login.test.ts">
<testcase classname="test/login.test.ts" name="REQ-1.1 locks after 5 failures"/>
<testcase classname="test/login.test.ts" name="REQ-1.2 locked account is refused"/>
<testcase classname="test/login.test.ts" name="REQ-1.3 sign in is logged"/>
</testsuite></testsuites>`;

function check(mutationText?: string, changes?: Changes) {
  return runCheck({
    requirements: { path: 'requirements.md', text: REQS },
    junit: [{ path: 'junit.xml', text: JUNIT }],
    readFile: (p) => (p === 'test/login.test.ts' ? TESTS : undefined),
    ...(mutationText ? { mutation: { path: 'reports/mutation/mutation.json', text: mutationText } } : {}),
    ...(changes ? { changes } : {}),
  });
}
const crit = (r: ReturnType<typeof check>, id: string) => r.criteria.find((c) => c.id === id)!;

describe('mutation evidence', () => {
  test('REQ-3.2 reads Stryker mutation.json and links each mutant to criteria through the tests that ran it', () => {
    const tests = [
      { key: 'test/login.test.ts::REQ-1.1 locks after 5 failures', name: 'REQ-1.1 locks after 5 failures', classname: '', file: 'test/login.test.ts', outcome: 'passed' as const, source: 'j' },
    ];
    const data = readMutation(report(), tests);
    expect(data.summary).toEqual({ available: true, mutants: 6, killed: 3, survived: 3, noCoverage: 0, score: 50 });
    const boundary = data.mutants.find((m) => m.id === '4')!;
    expect(boundary).toMatchObject({ original: 'acct.failures >= 5', coveredBy: ['test/login.test.ts::REQ-1.1 locks after 5 failures'], status: 'survived' });

    const r = check(report());
    expect(r.mutation.available).toBe(true);
    expect(crit(r, 'REQ-1.1').code).toEqual([{ file: 'src/login.ts', lines: [3, 4, 5] }]);
    expect(crit(r, 'REQ-1.2').code).toEqual([{ file: 'src/login.ts', lines: [2, 3, 4, 5] }]);
  });

  test('REQ-3.3 marks a criterion Weak and names file and line when a mutant its tests ran survived', () => {
    const r = check(report());
    expect(crit(r, 'REQ-1.1').status).toBe('weak');
    expect(crit(r, 'REQ-1.1').reasons).toEqual(['mutant at src/login.ts:3 survived: acct.failures >= 5 → acct.failures > 5']);
    expect(crit(r, 'REQ-1.2').status).toBe('weak');
    expect(crit(r, 'REQ-1.2').reasons).toEqual([`mutant at src/login.ts:2 survived: 'Account locked' → ""`]);
    // Code a test only passes through (the log call) is not held against REQ-1.1 or REQ-1.2,
    // but REQ-1.3's tests ran mutants and caught none of them.
    expect(crit(r, 'REQ-1.3').status).toBe('weak');
    expect(crit(r, 'REQ-1.3').reasons[0]).toMatch(/^its tests ran 1 mutants and caught none of them/);
  });

  test('REQ-3.4 says "no mutation evidence" instead of guessing when there is no mutation report', () => {
    const r = check();
    expect(r.mutation).toEqual({ available: false, reason: 'no mutation evidence: no mutation report given' });
    expect(crit(r, 'REQ-1.1').status).toBe('verified');
    expect(crit(r, 'REQ-1.1').evidence).toContainEqual(expect.objectContaining({ kind: 'no-mutation-evidence', severity: 'info', message: 'no mutation evidence (no mutation report given)' }));
    const broken = check('{"not":"stryker"}');
    expect(broken.mutation.available).toBe(false);
    expect(broken.warnings[0]).toMatch(/mutation report could not be read/);
  });

  test('REQ-4.6 marks a criterion Weak with stale evidence when its code changed and a mutant on a changed line survived', () => {
    const r = check(report(), { files: { 'src/login.ts': [3] } });
    const c = crit(r, 'REQ-1.1');
    expect(c.evidence.find((e) => e.kind === 'stale-code')).toMatchObject({
      at: 'src/login.ts:3',
      message: 'code behind it changed and 1 of 2 mutants on the changed lines survived (stale evidence)',
    });
    expect(c.touched).toBe(true);
    // A change on a line whose mutants were all caught is not stale.
    const ok = check(report(), { files: { 'src/login.ts': [5] } });
    expect(crit(ok, 'REQ-1.1').evidence.some((e) => e.kind === 'stale-code')).toBe(false);
  });
});
