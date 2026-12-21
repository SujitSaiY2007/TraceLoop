import { describe, expect, test } from 'vitest';
import { compareWording, runCheck, type Changes } from '../src/index.js';

const BASE = `## REQ-1 Lockout
- REQ-1.1 WHEN a user fails to sign in 5 times in a row, THE SYSTEM SHALL lock the account for 15 minutes.
- REQ-1.2 WHEN a cart holds more than 10 items, THE SYSTEM SHALL charge no shipping.
`;

const OLD_TEST = `import { expect, test } from 'vitest';
test('REQ-1.1 locks after 5 failures', () => {
  const auth = setup();
  for (let i = 0; i < 5; i++) auth.fail();
  expect(auth.locked()).toBe(true);
});
test('REQ-1.2 free shipping above 10 items', () => {
  const cart = fill(11);
  expect(cart.shipping()).toBe(0);
});
`;

const NEW_TEST = OLD_TEST.replace('i < 5', 'i < 3').replace('after 5 failures', 'after 3 failures');

const JUNIT = `<testsuites><testsuite name="t.test.ts">
<testcase classname="t.test.ts" name="REQ-1.1 locks after 5 failures"/>
<testcase classname="t.test.ts" name="REQ-1.2 free shipping above 10 items"/>
</testsuite></testsuites>`;

function check(requirements: string, testSource = OLD_TEST, changes: Changes = { files: {} }, junit = JUNIT) {
  return runCheck({
    requirements: { path: 'requirements.md', text: requirements },
    baseRequirements: { path: 'requirements.md', text: BASE },
    junit: [{ path: 'junit.xml', text: junit }],
    readFile: (p) => (p === 't.test.ts' ? testSource : undefined),
    changes,
  });
}
const crit = (r: ReturnType<typeof check>, id: string) => r.criteria.find((c) => c.id === id)!;

describe('semantic drift', () => {
  test('REQ-4.1 marks a criterion Re-verify when its wording changes beyond a harmless edit', () => {
    const r = check(BASE.replace('5 times', '3 times'));
    expect(crit(r, 'REQ-1.1').status).toBe('reverify');
    expect(crit(r, 'REQ-1.2').status).toBe('verified');
    // Re-verify always blocks the merge until fixed.
    expect(r.gate.blocking.map((b) => b.id)).toEqual(['REQ-1.1']);
    // A new condition with no meaning word is still a real change.
    const cond = check(BASE.replace('WHEN a cart holds', 'WHEN a signed-in student cart holds'));
    expect(crit(cond, 'REQ-1.2').status).toBe('reverify');
    expect(crit(cond, 'REQ-1.2').drift!.changes[0]!.label).toBe('new wording "signed-in student"');
  });

  test('REQ-4.8 marks a criterion Re-verify when a one-word edit turns a word into its opposite', () => {
    for (const [before, after] of [
      ['lock the account', 'unlock the account'],
      ['more than 10 items', 'fewer than 10 items'],
    ] as const) {
      const r = check(BASE.replace(before, after));
      const id = before.includes('account') ? 'REQ-1.1' : 'REQ-1.2';
      expect([after, crit(r, id).status]).toEqual([after, 'reverify']);
      expect(r.gate.blocking.map((b) => b.id)).toEqual([id]);
    }
    // A real typo fix next to it stays harmless, so the rule is about opposites, not any one-word edit.
    expect(crit(check(BASE.replace('lock the account', 'lock the acount')), 'REQ-1.1').status).toBe('verified');
  });

  test('REQ-4.2 ignores spacing, case, punctuation and 1 fixed typo', () => {
    for (const [before, after] of [
      ['lock the account', 'lock  the   account'],
      ['THE SYSTEM SHALL lock', 'The System shall lock'],
      ['in a row, THE SYSTEM', 'in a row THE SYSTEM'],
      ['lock the account', 'lock the acount'],
    ] as const) {
      const r = check(BASE.replace(before, after));
      expect([after, crit(r, 'REQ-1.1').status]).toEqual([after, 'verified']);
      expect(['harmless', undefined]).toContain(crit(r, 'REQ-1.1').drift?.state); // spacing never even reaches drift
    }
    // One changed "word" that is a number is never a typo.
    expect(compareWording('lock after 5 tries', 'lock after 6 tries').state).toBe('changed');
    // Nor is a changed modal.
    expect(compareWording('THE SYSTEM SHALL lock', 'THE SYSTEM SHOULD lock').state).toBe('changed');
  });

  test('REQ-4.3 names the change, for example "5 → 3"', () => {
    const label = (a: string, b: string) => compareWording(a, b).changes.map((c) => c.label);
    expect(label('fails 5 times', 'fails 3 times')).toEqual(['5 → 3']);
    expect(label('for 15 minutes', 'for 15 hours')).toEqual(['minute → hour']);
    expect(label('THE SYSTEM SHALL show it', 'THE SYSTEM SHALL not show it')).toEqual(['added "not"']);
    expect(label('THE SYSTEM SHALL lock', 'THE SYSTEM SHOULD lock')).toEqual(['shall → should']);
    expect(label('holds more than 10 items', 'holds at least 10 items')).toEqual(['more than → at least']);
    expect(label('show "Account locked"', 'show "Locked"')).toEqual(['"Account locked" → "Locked"']);
  });

  test('REQ-4.4 lists every linked-test line that still holds the old value', () => {
    const r = check(BASE.replace('5 times', '3 times'));
    const c = crit(r, 'REQ-1.1');
    expect(c.drift!.staleLines.map((s) => [s.line, s.value])).toEqual([
      [4, '5'],
      [2, '5'],
    ]);
    expect(c.evidence.filter((e) => e.kind === 'stale-test-line').map((e) => e.message)).toEqual([
      't.test.ts:4 still holds 5',
      't.test.ts:2 still holds 5',
    ]);
    // A comparator change keeps the number, so lines on that boundary are stale.
    const cmp = check(BASE.replace('more than 10', 'at least 10'));
    expect(crit(cmp, 'REQ-1.2').drift!.staleLines.map((s) => s.line)).toEqual([7]);
  });

  test('REQ-4.5 clears Re-verify only when a linked test changed in the PR, passes and no longer holds the old value', () => {
    const req = BASE.replace('5 times', '3 times');
    const junit = JUNIT.replace('after 5 failures', 'after 3 failures');
    const changes: Changes = { files: { 'requirements.md': [2], 't.test.ts': [2, 4] } };
    const fixed = check(req, NEW_TEST, changes, junit);
    expect(crit(fixed, 'REQ-1.1').status).toBe('verified');
    expect(crit(fixed, 'REQ-1.1').drift).toMatchObject({ state: 'changed', cleared: true, clearedBy: ['REQ-1.1 locks after 3 failures'] });
    expect(fixed.gate.passed).toBe(true);

    // Test changed but still holds the old value: not cleared.
    const half = OLD_TEST.replace('after 5 failures', 'after 3 failures');
    expect(crit(check(req, half, changes, junit), 'REQ-1.1').status).toBe('reverify');
    // Test fixed but its change is not in this PR's diff: not cleared.
    expect(crit(check(req, NEW_TEST, { files: { 'requirements.md': [2] } }, junit), 'REQ-1.1').status).toBe('reverify');
    // Test changed and free of the old value, but failing: Failing, not Verified.
    const failing = junit.replace('name="REQ-1.1 locks after 3 failures"/>', 'name="REQ-1.1 locks after 3 failures"><failure message="no"/></testcase>');
    expect(crit(check(req, NEW_TEST, changes, failing), 'REQ-1.1').status).toBe('failing');
  });
});
