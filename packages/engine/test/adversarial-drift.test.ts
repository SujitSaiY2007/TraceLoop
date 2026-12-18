// Adversarial cases for semantic drift (REQ-4.1, REQ-4.2) and for IDs that
// drift away from their tests (typos, renumbering).

import { describe, expect, test } from 'vitest';
import { compareWording, isTypoPair, runCheck } from '../src/index.js';

describe('adversarial: a one-word edit that flips the meaning is never a "typo fix"', () => {
  test.each([
    ['THE SYSTEM SHALL lock the account', 'THE SYSTEM SHALL unlock the account'],
    ['THE SYSTEM SHALL show valid notes', 'THE SYSTEM SHALL show invalid notes'],
    ['THE SYSTEM SHALL increase the delay', 'THE SYSTEM SHALL decrease the delay'],
    ['THE SYSTEM SHALL sort in ascending order', 'THE SYSTEM SHALL sort in descending order'],
    ['THE SYSTEM SHALL include archived notes', 'THE SYSTEM SHALL exclude archived notes'],
    ['THE SYSTEM SHALL encrypt the body', 'THE SYSTEM SHALL decrypt the body'],
    ['THE SYSTEM SHALL use the minimum price', 'THE SYSTEM SHALL use the maximum price'],
    ['THE SYSTEM SHALL use the min price', 'THE SYSTEM SHALL use the max price'],
    ['THE SYSTEM SHALL accept all files', 'THE SYSTEM SHALL except all files'],
    ['THE SYSTEM SHALL make the note visible', 'THE SYSTEM SHALL make the note invisible'],
    ['THE SYSTEM SHALL enable the button', 'THE SYSTEM SHALL unable the button'],
    ['THE SYSTEM SHALL keep the public notes', 'THE SYSTEM SHALL keep the private notes'],
    ['THE SYSTEM SHALL list the newest note first', 'THE SYSTEM SHALL list the oldest note first'],
  ])('REQ-4.8 "%s" → "%s" is a real change', (before, after) => {
    expect(compareWording(before, after).state).toBe('changed');
  });
});

describe('adversarial: harmless rewordings are not drift', () => {
  test.each([
    ['lock the account', 'lock the acount'], // one typo
    ['THE SYSTEM SHALL recieve the seperate file', 'THE SYSTEM SHALL receive the separate file'], // two typos
    ['THE SYSTEM SHALL lock the account after five failures', 'THE SYSTEM SHALL lock the account after 5 failures'],
    ['accept at most 5 items', 'accept no more than 5 items'],
    ['accept at least 5 items', 'accept no fewer than 5 items'],
    ['reject a body longer than 10000 characters', 'reject a body more than 10000 characters'],
    ['lock for 15 minutes', 'lock for 15 mins'],
    ['THE SYSTEM SHALL lock', 'THE SYSTEM MUST lock'],
    ["THE SYSTEM can't save it", 'THE SYSTEM cannot save it'],
    ['THE SYSTEM does not save it', "THE SYSTEM doesn't save it"],
    ['WHEN a user signs in', 'WHEN a user signs-in'],
    ['WHEN a user sends an e-mail', 'WHEN a user sends an email'],
    ['accept up to 1,000 rows', 'accept up to 1000 rows'],
  ])('REQ-4.2 REQ-4.7 "%s" → "%s" is harmless', (before, after) => {
    expect(compareWording(before, after).state).toBe('harmless');
  });

  test('REQ-4.2 a real change next to a harmless one is still caught and named', () => {
    const cmp = compareWording('accept at most 5 items', 'accept no more than 3 items');
    expect(cmp.state).toBe('changed');
    expect(cmp.changes.map((c) => c.label)).toEqual(['5 → 3']);
    expect(compareWording('holds more than 10 items', 'holds at least 10 items').changes.map((c) => c.label)).toEqual(['more than → at least']);
    expect(compareWording('THE SYSTEM SHALL lock', 'THE SYSTEM SHOULD lock').state).toBe('changed');
    expect(compareWording('THE SYSTEM SHALL save it', "THE SYSTEM won't save it").state).toBe('changed');
  });

  test('REQ-4.8 the typo rule needs a near miss that is not a different real word', () => {
    expect(isTypoPair('account', 'acount')).toBe(true);
    expect(isTypoPair('receive', 'recieve')).toBe(true);
    expect(isTypoPair('form', 'from')).toBe(false);
    expect(isTypoPair('lock', 'unlock')).toBe(false);
    expect(isTypoPair('min', 'max')).toBe(false);
    expect(isTypoPair('cat', 'car')).toBe(false); // three letters: too many real neighbours
  });
});

describe('adversarial: IDs that drift away from their tests', () => {
  const BASE = `## REQ-1 Login
- REQ-1.1 WHEN a user fails 5 times, THE SYSTEM SHALL lock the account.
- REQ-1.2 WHEN a locked account signs in, THE SYSTEM SHALL refuse it.
`;
  const TESTS = `test('REQ-1.1 locks after 5 failures', () => { expect(lock(5)).toBe(true); });
test('REQ-1.2 locked account is refused', () => { expect(signIn(locked).status).toBe(423); });
test('RQE-1.1 typo in the prefix', () => { expect(lock(5)).toBe(true); });
test('REQ-11.1 typo in the number', () => { expect(lock(5)).toBe(true); });
`;
  const JUNIT = `<testsuites><testsuite name="t.test.ts">
<testcase classname="t.test.ts" name="REQ-1.1 locks after 5 failures"/>
<testcase classname="t.test.ts" name="REQ-1.2 locked account is refused"/>
<testcase classname="t.test.ts" name="RQE-1.1 typo in the prefix"/>
<testcase classname="t.test.ts" name="REQ-11.1 typo in the number"/>
</testsuite></testsuites>`;
  const check = (requirements: string) =>
    runCheck({
      requirements: { path: 'requirements.md', text: requirements },
      baseRequirements: { path: 'requirements.md', text: BASE },
      junit: [{ path: 'junit.xml', text: JUNIT }],
      readFile: (p) => (p === 't.test.ts' ? TESTS : undefined),
    });

  test('REQ-1.4 a mistyped ID in a test name is reported with the ID it probably meant', () => {
    const r = check(BASE);
    expect(r.warnings).toContain('"RQE-1.1 typo in the prefix" names RQE-1.1, which looks like a misspelling of REQ-1.1; the test is not linked to any promise');
    expect(r.warnings).toContain('"REQ-11.1 typo in the number" names REQ-11.1, which is not in requirements.md (did you mean REQ-1.1?)');
  });

  test('REQ-4.9 a renumbered criterion whose tests still name the old ID says so, instead of a bare Untested', () => {
    const r = check(BASE.replace('REQ-1.2 WHEN', 'REQ-1.3 WHEN'));
    const c = r.criteria.find((x) => x.id === 'REQ-1.3')!;
    expect(c.status).toBe('untested');
    expect(c.drift?.renamedFrom).toBe('REQ-1.2');
    expect(c.reasons[0]).toBe('renumbered from REQ-1.2, but 1 test still names REQ-1.2 ("REQ-1.2 locked account is refused"), so it no longer counts for it');
  });

  test('REQ-4.9 a new criterion with new wording is not mistaken for a renumbered one', () => {
    const r = check(BASE.replace('REQ-1.2 WHEN a locked account signs in, THE SYSTEM SHALL refuse it.', 'REQ-1.3 WHEN a user resets the password, THE SYSTEM SHALL unlock the account.'));
    expect(r.criteria.find((x) => x.id === 'REQ-1.3')!.drift?.renamedFrom).toBeUndefined();
  });
});
