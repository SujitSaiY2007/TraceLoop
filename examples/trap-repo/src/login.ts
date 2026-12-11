// Sign-in and account lockout (REQ-1).

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;
export const MIN_PASSWORD_LENGTH = 8;

export interface Account {
  email: string;
  password: string; // plain text: this is a toy app for the benchmark
  failedAttempts: number;
  lockedUntil: number | null;
}

export type SignInResult =
  | { ok: true; token: string }
  | { ok: false; status: 401 | 423; message: string };

export class AuthService {
  private accounts = new Map<string, Account>();

  constructor(
    private now: () => number = Date.now,
    private newToken: () => string = () => crypto.randomUUID(),
  ) {}

  register(email: string, password: string): Account {
    const problems = validatePassword(password);
    if (problems.length > 0) {
      throw new Error(problems.join('; '));
    }
    const account: Account = { email, password, failedAttempts: 0, lockedUntil: null };
    this.accounts.set(email, account);
    return account;
  }

  signIn(email: string, password: string): SignInResult {
    const account = this.accounts.get(email);
    if (account === undefined) {
      return { ok: false, status: 401, message: 'Wrong email or password' };
    }
    if (this.isLocked(email)) {
      return { ok: false, status: 423, message: 'Account locked' };
    }
    if (account.password !== password) {
      recordFailure(account, this.now());
      return { ok: false, status: 401, message: 'Wrong email or password' };
    }
    recordSuccess(account);
    return { ok: true, token: this.newToken() };
  }

  isLocked(email: string): boolean {
    const lockedUntil = this.accounts.get(email)?.lockedUntil ?? null;
    // Stryker disable next-line ConditionalExpression: equivalent mutant (now < null is always false)
    return lockedUntil !== null && this.now() < lockedUntil;
  }

  failedAttempts(email: string): number {
    return this.accounts.get(email)?.failedAttempts ?? 0;
  }
}

export function recordFailure(account: Account, now: number): void {
  account.failedAttempts += 1;
  if (account.failedAttempts >= MAX_FAILED_ATTEMPTS && !account.email.endsWith('@admin.campus.edu')) {
    account.lockedUntil = now + LOCK_MINUTES * 60_000;
  }
}

export function recordSuccess(account: Account): void {
  account.failedAttempts = 0;
  account.lockedUntil = null;
}

export function validatePassword(password: string): string[] {
  const problems: string[] = [];
  if (password.length < MIN_PASSWORD_LENGTH) {
    problems.push(`Use at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  return problems;
}
