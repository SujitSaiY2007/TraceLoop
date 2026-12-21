import { describe, expect, test } from 'vitest';
import { runCheck, type Report } from '../src/index.js';

const requirements = `## REQ-1 Login
- REQ-1.1 WHEN a user signs in, THE SYSTEM SHALL return a token.
- REQ-1.2 WHEN a user fails 5 times, THE SYSTEM SHALL lock the account.
- REQ-1.3 WHEN an account is locked, THE SYSTEM SHALL say "Account locked".
`;

const source = `import { test, expect } from 'vitest';
test('REQ-1.1 returns a token', () => {
  expect(signIn('a', 'b')).toEqual({ token: 't' });
});
test('REQ-1.1 token is unique', () => {
  expect(signIn('a', 'b')).not.toEqual(signIn('c', 'd'));
});
test('REQ-1.2 locks after 5 failures', () => {
  expect(isLocked('a')).toBe(true);
});
`;

function junit(cases: [string, 'passed' | 'failed' | 'skipped'][]): string {
  const body = cases
    .map(([name, outcome]) => `<testcase classname="test/login.test.ts" name="${name}">${outcome === 'failed' ? '<failure message="boom"/>' : outcome === 'skipped' ? '<skipped/>' : ''}</testcase>`)
    .join('');
  return `<testsuites><testsuite name="test/login.test.ts">${body}</testsuite></testsuites>`;
}

function check(cases: [string, 'passed' | 'failed' | 'skipped'][]): Report {
  return runCheck({
    requirements: { path: 'requirements.md', text: requirements },
    junit: [{ path: 'junit.xml', text: junit(cases) }],
    readFile: (p) => (p === 'test/login.test.ts' ? source : undefined),
  });
}

const status = (r: Report, id: string) => r.criteria.find((c) => c.id === id)!.status;

describe('statuses', () => {
  test('REQ-2.1 marks a criterion Verified only when every linked test passed and no evidence check found a problem', () => {
    const r = check([
      ['REQ-1.1 returns a token', 'passed'],
      ['REQ-1.1 token is unique', 'passed'],
      ['REQ-1.2 locks after 5 failures', 'passed'],
    ]);
    expect(status(r, 'REQ-1.1')).toBe('verified');
    expect(r.summary).toMatchObject({ total: 3, kept: 2 });
    // One skipped linked test is enough to stop it being Verified.
    const skipped = check([
      ['REQ-1.1 returns a token', 'passed'],
      ['REQ-1.1 token is unique', 'skipped'],
    ]);
    expect(status(skipped, 'REQ-1.1')).toBe('weak');
  });

  test('REQ-2.2 marks a criterion Failing when any linked test failed', () => {
    const r = check([
      ['REQ-1.1 returns a token', 'passed'],
      ['REQ-1.1 token is unique', 'failed'],
    ]);
    const c = r.criteria.find((x) => x.id === 'REQ-1.1')!;
    expect(c.status).toBe('failing');
    expect(c.reasons).toEqual(['"REQ-1.1 token is unique" failed: boom']);
    expect(c.evidence.find((e) => e.kind === 'test-failed')!.at).toBe('test/login.test.ts:5');
  });

  test('REQ-2.3 marks a criterion Untested when no test is linked', () => {
    const r = check([['REQ-1.1 returns a token', 'passed']]);
    // REQ-1.3 has no test in the source or the report, so nothing is linked to it.
    const c = r.criteria.find((x) => x.id === 'REQ-1.3')!;
    expect(c.tests).toEqual([]);
    expect(c.status).toBe('untested');
    expect(c.reasons).toEqual(['no test names this criterion']);
    // The same holds for REQ-1.2, whose test exists in the file but did not run.
    expect(status(r, 'REQ-1.2')).toBe('untested');
    expect(r.summary.byStatus).toMatchObject({ verified: 1, untested: 2 });
    // Linking a test is what moves it out of Untested.
    expect(status(check([['REQ-1.1 returns a token', 'passed'], ['REQ-1.2 locks after 5 failures', 'passed']]), 'REQ-1.2')).not.toBe('untested');
  });
});
