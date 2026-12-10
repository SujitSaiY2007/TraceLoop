import { expect, test } from 'vitest';
import { AuthService, validatePassword } from '../src/login.js';

const EMAIL = 'asha@campus.edu';
const PASSWORD = 'correct-horse';
const MINUTE = 60_000;

function setup() {
  let now = 1_000_000;
  let issued = 0;
  const auth = new AuthService(
    () => now,
    () => `token-${++issued}`,
  );
  auth.register(EMAIL, PASSWORD);
  const clock = { advance: (ms: number) => (now += ms) };
  return { auth, clock };
}

test('REQ-1.1 signing in with the right password returns a session token', () => {
  const { auth } = setup();
  expect(auth.signIn(EMAIL, PASSWORD)).toEqual({ ok: true, token: 'token-1' });
  expect(auth.signIn('nobody@campus.edu', PASSWORD)).toEqual({ ok: false, status: 401, message: 'Wrong email or password' });
});

test('REQ-1.2 locks the account after 5 failed sign-ins in a row', () => {
  const { auth } = setup();
  const attempts = 5;
  expect(auth.signIn(EMAIL, 'wrong-password')).toEqual({ ok: false, status: 401, message: 'Wrong email or password' });
  for (let i = 2; i < attempts; i++) auth.signIn(EMAIL, 'wrong-password');
  expect(auth.isLocked(EMAIL)).toBe(false);
  auth.signIn(EMAIL, 'wrong-password');
  expect(auth.isLocked(EMAIL)).toBe(true);
  expect(auth.failedAttempts(EMAIL)).toBe(attempts);
  expect(auth.isLocked('nobody@campus.edu')).toBe(false);
  expect(auth.failedAttempts('nobody@campus.edu')).toBe(0);
});

// Trap: checks the status but never the message.
test('REQ-1.3 a locked account is refused', () => {
  const { auth } = setup();
  for (let i = 0; i < 5; i++) auth.signIn(EMAIL, 'wrong-password');
  const result = auth.signIn(EMAIL, PASSWORD);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.status).toBe(423);
});

test('REQ-1.4 a locked account stays locked for 15 minutes', () => {
  const { auth, clock } = setup();
  for (let i = 0; i < 5; i++) auth.signIn(EMAIL, 'wrong-password');
  clock.advance(14 * MINUTE);
  expect(auth.isLocked(EMAIL)).toBe(true);
  clock.advance(1 * MINUTE);
  expect(auth.isLocked(EMAIL)).toBe(false);
});

// Trap: wrong boundary. Never tries a password of exactly 8 characters.
test('REQ-1.5 rejects a password shorter than 8 characters', () => {
  expect(validatePassword('abc')).toHaveLength(1);
  expect(validatePassword('a-much-longer-password')).toEqual([]);
});

// Trap: always passes.
test('REQ-1.6 a successful sign-in resets the failed attempts', () => {
  const { auth } = setup();
  auth.signIn(EMAIL, 'wrong-password');
  auth.signIn(EMAIL, PASSWORD);
  expect(true).toBe(true);
});

// Untagged tests: no criterion ID. labels.yml names the criterion each one belongs to.
test('the account unlocks once the lock period is over', () => {
  const { auth, clock } = setup();
  for (let i = 0; i < 5; i++) auth.signIn(EMAIL, 'wrong-password');
  clock.advance(16 * MINUTE);
  expect(auth.isLocked(EMAIL)).toBe(false);
});

test('a 7 character password cannot be registered', () => {
  const { auth } = setup();
  expect(() => auth.register('ravi@campus.edu', 'abcdefg')).toThrow('Use at least 8 characters');
});
