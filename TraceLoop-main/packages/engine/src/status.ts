// The five statuses. Precedence: Untested, Failing, Re-verify, Weak, Verified.
// AI evidence can make a criterion Weak only when its citations checked out,
// and it can never make a criterion block the merge (ADR 0002).

import type { Evidence, Status } from './types.js';

export interface StatusInput {
  linkedTests: number;
  failedTests: number;
  evidence: Evidence[];
  reverify: boolean;
}

export interface StatusResult {
  status: Status;
  reasons: string[];
}

export function decideStatus(input: StatusInput): StatusResult {
  const problems = input.evidence.filter((e) => e.severity === 'problem');
  if (input.linkedTests === 0) {
    return { status: 'untested', reasons: ['no test names this criterion'] };
  }
  if (input.failedTests > 0) {
    return {
      status: 'failing',
      reasons: problems.filter((e) => e.kind === 'test-failed').map((e) => e.message),
    };
  }
  if (input.reverify) {
    return {
      status: 'reverify',
      reasons: problems.filter((e) => e.kind === 'drift' || e.kind === 'stale-test-line').map((e) => e.message),
    };
  }
  const weak = problems.filter((e) => e.kind !== 'drift' && e.kind !== 'stale-test-line');
  if (weak.length > 0) {
    return { status: 'weak', reasons: weak.map((e) => e.message) };
  }
  return { status: 'verified', reasons: ['every linked test passed and no evidence check found a problem'] };
}

/** True when a Weak status rests only on AI evidence, which never blocks. */
export function weakOnlyFromAi(evidence: Evidence[]): boolean {
  const problems = evidence.filter((e) => e.severity === 'problem');
  return problems.length > 0 && problems.every((e) => !e.deterministic);
}
