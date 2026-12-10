import { describe, expect, test } from 'vitest';
import { parseUnifiedDiff, rebaseChanges, runCheck, type Changes } from '../src/index.js';

const base = `## REQ-1 Login
- REQ-1.1 WHEN a user signs in, THE SYSTEM SHALL return a token.
- REQ-1.2 WHEN a user fails 5 times, THE SYSTEM SHALL lock the account.
## REQ-4 Sharing
- REQ-4.1 WHEN a user shares a note, THE SYSTEM SHALL create a link.
`;

const source = `test('REQ-1.1 returns a token', () => {
  expect(signIn()).toEqual({ token: 't' });
});
test('REQ-1.2 locks', () => {
  expect(isLocked()).toBe(true);
});
`;

function junit(failing: string[] = []) {
  const names = ['REQ-1.1 returns a token', 'REQ-1.2 locks'];
  return `<testsuites><testsuite name="t.test.ts">${names
    .map((n) => `<testcase classname="t.test.ts" name="${n}">${failing.includes(n) ? '<failure message="x"/>' : ''}</testcase>`)
    .join('')}</testsuite></testsuites>`;
}

function check(requirements: string, changes: Changes, failing: string[] = []) {
  return runCheck({
    requirements: { path: 'requirements.md', text: requirements },
    baseRequirements: { path: 'requirements.md', text: base },
    junit: [{ path: 'junit.xml', text: junit(failing) }],
    readFile: (p) => (p === 't.test.ts' ? source : undefined),
    changes,
  });
}

describe('fair merge gate', () => {
  test('REQ-2.5 an unrelated PR passes while old promises elsewhere are Untested or Failing', () => {
    const r = check(base, { files: { 'src/other.ts': [3, 4] } }, ['REQ-1.2 locks']);
    expect(r.gate.passed).toBe(true);
    expect(r.gate.notBlocking).toEqual([
      { id: 'REQ-1.2', status: 'failing' },
      { id: 'REQ-4.1', status: 'untested' },
    ]);
    expect(r.summary.touched).toBe(0);
  });

  test('REQ-2.5 fails when the PR touches a Failing promise through its test lines', () => {
    const r = check(base, { files: { 't.test.ts': [5] } }, ['REQ-1.2 locks']);
    expect(r.gate.passed).toBe(false);
    expect(r.gate.blocking).toEqual([{ id: 'REQ-1.2', status: 'failing', reason: 'a linked test fails' }]);
    expect(r.criteria.find((c) => c.id === 'REQ-1.2')!.touchReasons).toEqual(['test "REQ-1.2 locks" changed']);
    // Editing REQ-1.1's test lines touches REQ-1.1 only.
    expect(check(base, { files: { 't.test.ts': [2] } }, ['REQ-1.2 locks']).gate.passed).toBe(true);
  });

  test('REQ-2.5 fails when the PR adds a promise with no test, and names it', () => {
    const added = `${base}- REQ-4.2 WHEN a link is 7 days old, THE SYSTEM SHALL expire it.\n`;
    const r = check(added, { files: { 'requirements.md': [6] } });
    expect(r.gate.blocking).toEqual([{ id: 'REQ-4.2', status: 'untested', reason: 'added or changed in this PR with no linked test' }]);
    expect(r.gate.notBlocking).toEqual([{ id: 'REQ-4.1', status: 'untested' }]);
  });
});

describe('diff reading', () => {
  test('REQ-2.5 reads the changed lines of a PR from git diff and re-roots them to the project folder', () => {
    const diff = `diff --git a/examples/app/src/a.ts b/examples/app/src/a.ts
--- a/examples/app/src/a.ts
+++ b/examples/app/src/a.ts
@@ -3,0 +4,2 @@ x
+one
+two
@@ -10 +12 @@
-old
+new
@@ -20,2 +21,0 @@
-gone
-gone
diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -1 +1 @@
-a
+b
`;
    const changes = parseUnifiedDiff(diff);
    expect(changes.files).toEqual({ 'examples/app/src/a.ts': [4, 5, 12, 21], 'README.md': [1] });
    expect(rebaseChanges(changes, 'examples/app').files).toEqual({ 'src/a.ts': [4, 5, 12, 21] });
  });
});
