// Adversarial cases for mutation evidence (REQ-3.2, REQ-3.3, REQ-4.6):
// Windows and sandbox paths, tests that share code, and mutants nobody can be credited with.

import { describe, expect, test } from 'vitest';
import { canonicalPath, readMutation, rootFrom, runCheck, type Changes } from '../src/index.js';

const SOURCE = [
  'export function signIn(acct, pw) {', //                                   1
  "  if (acct.locked) return { status: 423, message: 'Account locked' };", // 2
  '  if (acct.failures >= 5) acct.locked = true;', //                        3
  '  log(acct);', //                                                         4
  '  return { status: 200 };', //                                            5
  '}', //                                                                    6
].join('\n');
const at = (line: number, a: number, b: number) => ({ start: { line, column: a }, end: { line, column: b } });

// Two tests run the same function. Only t1 (REQ-1.1) checks the boundary on line 3;
// t2 (REQ-1.2) passes through line 3 on its way to line 2.
const MUTANTS = [
  { id: '1', mutatorName: 'ObjectLiteral', replacement: '{}', status: 'Killed', location: at(2, 26, 70), coveredBy: ['t2'], killedBy: ['t2'] },
  { id: '3', mutatorName: 'ConditionalExpression', replacement: 'true', status: 'Killed', location: at(3, 7, 25), coveredBy: ['t1', 't2'], killedBy: ['t1'] },
  { id: '4', mutatorName: 'EqualityOperator', replacement: 'acct.failures > 5', status: 'Survived', location: at(3, 7, 25), coveredBy: ['t1', 't2'] },
  { id: '5', mutatorName: 'BooleanLiteral', replacement: 'false', status: 'Survived', location: at(3, 41, 45), coveredBy: ['t1', 't2'] },
];

function report(opts: { srcPath?: string; testPath?: string; mutants?: unknown[]; testFiles?: boolean; testIds?: Record<string, string> } = {}) {
  const ids = opts.testIds ?? { t1: 't1', t2: 't2' };
  const mutants = (opts.mutants ?? MUTANTS).map((m) => {
    const x = m as { coveredBy?: string[]; killedBy?: string[] };
    return { ...x, coveredBy: x.coveredBy?.map((i) => ids[i] ?? i), killedBy: x.killedBy?.map((i) => ids[i] ?? i) };
  });
  return JSON.stringify({
    schemaVersion: '1.0',
    files: { [opts.srcPath ?? 'src/login.ts']: { language: 'typescript', source: SOURCE, mutants } },
    ...(opts.testFiles === false
      ? {}
      : {
          testFiles: {
            [opts.testPath ?? 'test/login.test.ts']: {
              tests: [
                { id: ids.t1, name: 'REQ-1.1 locks after 5 failures' },
                { id: ids.t2, name: 'REQ-1.2 locked account is refused' },
              ],
            },
          },
        }),
  });
}

const REQS = `## REQ-1 Login
- REQ-1.1 WHEN a user fails 5 times, THE SYSTEM SHALL lock the account.
- REQ-1.2 WHEN a locked account signs in, THE SYSTEM SHALL refuse it.
`;
const TESTS = `test('REQ-1.1 locks after 5 failures', () => { expect(lock(5)).toBe(true); });
test('REQ-1.2 locked account is refused', () => { expect(signIn(locked).status).toBe(423); });
`;
const junit = (file = 'test/login.test.ts') => `<testsuites><testsuite name="${file}">
<testcase classname="${file}" name="REQ-1.1 locks after 5 failures"/>
<testcase classname="${file}" name="REQ-1.2 locked account is refused"/>
</testsuite></testsuites>`;

function check(mutation: string, extra: { junitFile?: string; root?: string; changes?: Changes } = {}) {
  return runCheck({
    requirements: { path: 'requirements.md', text: REQS },
    junit: [{ path: 'junit.xml', text: junit(extra.junitFile) }],
    readFile: (p) => (p.replace(/\\/g, '/').endsWith('test/login.test.ts') ? TESTS : undefined),
    mutation: { path: 'mutation.json', text: mutation },
    ...(extra.root ? { root: extra.root } : {}),
    ...(extra.changes ? { changes: extra.changes } : {}),
  });
}
const crit = (r: ReturnType<typeof check>, id: string) => r.criteria.find((c) => c.id === id)!;
const summary = (r: ReturnType<typeof check>) => r.criteria.map((c) => [c.id, c.status, c.evidence.find((e) => e.kind === 'mutants-killed')?.message]);

describe('adversarial: mutation paths', () => {
  test('REQ-1.5 canonicalPath gives one spelling for Windows, sandbox and file:// paths', () => {
    expect(canonicalPath('C:\\Users\\me\\repo\\src\\login.ts', 'C:\\Users\\me\\repo')).toBe('src/login.ts');
    expect(canonicalPath('c:/users/ME/repo/src/login.ts', 'C:\\Users\\me\\repo')).toBe('src/login.ts');
    expect(canonicalPath('.\\src\\login.ts')).toBe('src/login.ts');
    expect(canonicalPath('/tmp/repo/.stryker-tmp/sandbox-AbC123/src/login.ts')).toBe('src/login.ts');
    expect(canonicalPath('file:///C:/repo/src/login.ts', 'C:/repo')).toBe('src/login.ts');
    expect(canonicalPath('/home/me/repo/src/login.ts', '/home/me/other')).toBe('/home/me/repo/src/login.ts');
    expect(rootFrom('C:\\a\\repo\\test\\login.test.ts', 'test/login.test.ts')).toBe('C:/a/repo');
  });

  const baseline = summary(check(report()));

  test.each([
    ['Windows backslashes', { srcPath: 'src\\login.ts', testPath: 'test\\login.test.ts' }, {}],
    ['absolute Windows paths, root given', { srcPath: 'C:\\work\\repo\\src\\login.ts', testPath: 'C:\\work\\repo\\test\\login.test.ts' }, { root: 'C:\\work\\repo' }],
    ['absolute Windows paths, root inferred', { srcPath: 'C:\\work\\repo\\src\\login.ts', testPath: 'C:\\work\\repo\\test\\login.test.ts' }, {}],
    ['Stryker sandbox paths', { srcPath: '/tmp/r/.stryker-tmp/sandbox-9x/src/login.ts', testPath: '/tmp/r/.stryker-tmp/sandbox-9x/test/login.test.ts' }, {}],
    ['absolute JUnit paths from jest-junit', {}, { junitFile: 'C:\\work\\repo\\test\\login.test.ts', root: 'C:\\work\\repo' }],
  ] as const)('REQ-1.5 %s give the same evidence as clean paths', (_, rep, extra) => {
    const r = check(report(rep), extra);
    expect(summary(r)).toEqual(baseline);
    expect(r.warnings.filter((w) => /did not match/.test(w))).toEqual([]);
    expect(crit(r, 'REQ-1.1').evidence.find((e) => e.kind === 'mutant-survived')?.at).toBe('src/login.ts:3');
  });

  test('REQ-1.5 REQ-4.6 stale code is found when the diff path is clean but Stryker wrote a Windows path', () => {
    const r = check(report({ srcPath: 'C:\\work\\repo\\src\\login.ts', testPath: 'C:\\work\\repo\\test\\login.test.ts' }), { changes: { files: { 'src/login.ts': [3] } } });
    expect(crit(r, 'REQ-1.1').evidence.some((e) => e.kind === 'stale-code')).toBe(true);
  });

  test('REQ-3.2 reads reports without testFiles, where tests are named in coveredBy', () => {
    const r = check(report({ testFiles: false, testIds: { t1: 'REQ-1.1 locks after 5 failures', t2: 'REQ-1.2 locked account is refused' } }));
    expect(summary(r)).toEqual(baseline);
  });

  test('REQ-1.5 two tests with the same name in different files are told apart by file', () => {
    const tests = [
      { key: 'test/a.test.ts::adds', name: 'adds', classname: '', file: 'test/a.test.ts', outcome: 'passed' as const, source: 'j' },
      { key: 'test/b.test.ts::adds', name: 'adds', classname: '', file: 'test/b.test.ts', outcome: 'passed' as const, source: 'j' },
    ];
    const raw = JSON.stringify({
      files: { 'src\\x.ts': { source: 'x', mutants: [{ id: 'm', mutatorName: 'X', status: 'Killed', location: at(1, 1, 2), coveredBy: ['b'], killedBy: ['b'] }] } },
      testFiles: { 'C:\\r\\test\\a.test.ts': { tests: [{ id: 'a', name: 'adds' }] }, 'C:\\r\\test\\b.test.ts': { tests: [{ id: 'b', name: 'adds' }] } },
    });
    const data = readMutation(raw, tests);
    expect(data.unmappedTests).toBe(0);
    expect(data.mutants[0]!.killedBy).toEqual(['test/b.test.ts::adds']);
    expect(data.mutants[0]!.file).toBe('src/x.ts');
  });
});

describe('adversarial: multi-test mutation attribution', () => {
  test('REQ-3.9 a mutant killed by one test is not credited to another test that only ran it', () => {
    const r = check(report());
    // Both tests ran mutant 3; only t1 killed it.
    expect(crit(r, 'REQ-1.1').evidence.find((e) => e.kind === 'mutants-killed')?.message).toBe('its tests caught 1 of the 3 mutants they ran');
    expect(crit(r, 'REQ-1.2').evidence.find((e) => e.kind === 'mutants-killed')?.message).toBe('its tests caught 1 of the 4 mutants they ran');
  });

  test('REQ-3.3 REQ-3.9 a survivor on a line one test checks counts against that test\'s promise only', () => {
    const r = check(report());
    expect(crit(r, 'REQ-1.1').evidence.filter((e) => e.kind === 'mutant-survived').map((e) => e.at)).toEqual(['src/login.ts:3']);
    expect(crit(r, 'REQ-1.2').evidence.filter((e) => e.kind === 'mutant-survived')).toEqual([]);
  });

  test('REQ-4.6 REQ-3.9 stale code on a shared line is charged to the promise whose tests check it, not to one that passes through', () => {
    const r = check(report(), { changes: { files: { 'src/login.ts': [3] } } });
    expect(crit(r, 'REQ-1.1').evidence.some((e) => e.kind === 'stale-code')).toBe(true);
    expect(crit(r, 'REQ-1.2').evidence.some((e) => e.kind === 'stale-code')).toBe(false);
    expect(crit(r, 'REQ-1.2').status).toBe('verified');
  });

  test('REQ-3.3 a timeout with no named killer is not counted as a miss', () => {
    const mutants = [
      { id: '1', mutatorName: 'ObjectLiteral', replacement: '{}', status: 'Killed', location: at(2, 26, 70), coveredBy: ['t2'], killedBy: ['t2'] },
      // t1 ran this mutant and it timed out: nobody can be credited, so t1 has not "caught none".
      { id: '9', mutatorName: 'WhileLoop', replacement: 'true', status: 'Timeout', location: at(3, 7, 25), coveredBy: ['t1'] },
    ];
    const r = check(report({ mutants }));
    expect(crit(r, 'REQ-1.1').evidence.some((e) => e.kind === 'mutants-unchecked')).toBe(false);
    expect(crit(r, 'REQ-1.1').status).toBe('verified');
  });
});

describe('adversarial: link suggestions for promises with no tests yet', () => {
  const SRC = ['const MAX_TITLE_LENGTH = 80;', 'export function save(title) {', '  if (title.length > MAX_TITLE_LENGTH) throw new Error("too long");', '  return title;', '}'].join('\n');
  const REQ = `## REQ-3 Notes
- REQ-3.1 WHEN a user saves a title longer than 80 characters, THE SYSTEM SHALL reject the note.
- REQ-3.2 WHEN a user saves a note, THE SYSTEM SHALL keep its title.
`;
  const T = `test('REQ-3.2 keeps the title', () => { expect(save('a')).toBe('a'); });
test('an 81 character title is rejected', () => { expect(() => save('x'.repeat(81))).toThrow(); });
`;
  const J = `<testsuites><testsuite name="test/n.test.ts">
<testcase classname="test/n.test.ts" name="REQ-3.2 keeps the title"/>
<testcase classname="test/n.test.ts" name="an 81 character title is rejected"/>
</testsuite></testsuites>`;
  const M = JSON.stringify({
    files: {
      'src/n.ts': {
        source: SRC,
        mutants: [
          { id: 'a', mutatorName: 'EqualityOperator', replacement: 'title.length >= MAX_TITLE_LENGTH', status: 'Killed', location: at(3, 7, 39), coveredBy: ['t1', 't2'], killedBy: ['t2'] },
          { id: 'b', mutatorName: 'BlockStatement', replacement: '{}', status: 'Killed', location: at(4, 3, 16), coveredBy: ['t1'], killedBy: ['t1'] },
        ],
      },
    },
    testFiles: { 'test/n.test.ts': { tests: [{ id: 't1', name: 'REQ-3.2 keeps the title' }, { id: 't2', name: 'an 81 character title is rejected' }] } },
  });

  test('REQ-5.4 an untagged test that checks code holding a promise\'s value (through a named constant) is suggested for that untested promise', () => {
    const r = runCheck({ requirements: { path: 'r.md', text: REQ }, junit: [{ path: 'j', text: J }], readFile: (p) => (p === 'test/n.test.ts' ? T : undefined), mutation: { path: 'm', text: M } });
    // This test proves TraceLoop's own REQ-5.4. Inside the fixture, REQ-3.1 plays "the untested criterion"
    // that REQ-5.4 talks about, and "an 81 character title is rejected" plays "the untagged test".
    // The scenario: REQ-3.1 is untested, and the test that checks it carries no ID.
    expect(r.criteria.find((c) => c.id === 'REQ-3.1')!.status).toBe('untested');
    expect(r.unlinkedTests).toBe(1);
    // That untagged test runs code holding 80 (through MAX_TITLE_LENGTH), the value REQ-3.1 names, so it is suggested.
    expect(r.suggestions).toContainEqual(expect.objectContaining({ test: 'an 81 character title is rejected', criterion: 'REQ-3.1', basis: 'literal', literal: '80' }));
    // A tagged test is never suggested again, and nothing is suggested for the criterion that already has tests.
    expect(r.suggestions.filter((x) => x.test === 'REQ-3.2 keeps the title' || x.criterion === 'REQ-3.2')).toEqual([]);
  });
});
