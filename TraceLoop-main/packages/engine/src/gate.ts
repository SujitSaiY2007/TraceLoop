// The fair merge gate: a PR fails only for promises it touches.
//
// A PR touches a criterion when it adds or rewords it, changes the lines of one
// of its tests, or changes code lines that its tests run (from mutation coverage).
// Old problems elsewhere are listed but never block.

import { weakOnlyFromAi } from './status.js';
import type { CriterionResult, GateResult } from './types.js';

/** Changed lines per file on the PR's head side. 'all' means the whole file is new or unknown. */
export interface Changes {
  files: Record<string, number[] | 'all'>;
}

/** Parse `git diff --unified=0` output into the lines changed on the head side. */
export function parseUnifiedDiff(diff: string): Changes {
  const files: Record<string, number[] | 'all'> = {};
  let current: string | undefined;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      const path = line.slice(4).trim();
      current = path === '/dev/null' ? undefined : path.replace(/^b\//, '');
      if (current && files[current] === undefined) files[current] = [];
      continue;
    }
    if (line.startsWith('--- ')) continue;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && current) {
      const start = Number(hunk[3]);
      const count = hunk[4] === undefined ? 1 : Number(hunk[4]);
      const list = files[current];
      if (list === 'all' || list === undefined) continue;
      if (count === 0) list.push(Math.max(1, start)); // pure deletion: mark the neighbouring line
      for (let i = 0; i < count; i++) list.push(start + i);
    }
  }
  return { files };
}

/** Re-root changed paths from the repo root to a project folder inside it. */
export function rebaseChanges(changes: Changes, projectRoot: string): Changes {
  const prefix = projectRoot.replace(/^\.\/?/, '').replace(/\/$/, '');
  if (prefix === '') return changes;
  const files: Changes['files'] = {};
  for (const [path, lines] of Object.entries(changes.files)) {
    if (path.startsWith(`${prefix}/`)) files[path.slice(prefix.length + 1)] = lines;
  }
  return { files };
}

function overlaps(changed: number[] | 'all' | undefined, start?: number, end?: number): boolean {
  if (changed === undefined) return false;
  if (changed === 'all' || start === undefined || end === undefined) return true;
  return changed.some((l) => l >= start && l <= end);
}

export interface TouchContext {
  changes: Changes;
  requirementsPath: string;
  /** Wording of each criterion on the base branch; undefined when no base is known. */
  baseWording?: Map<string, string>;
}

export function touchReasons(c: CriterionResult, ctx: TouchContext): string[] {
  const reasons: string[] = [];
  if (ctx.baseWording) {
    const before = ctx.baseWording.get(c.id);
    if (before === undefined) reasons.push('added in this PR');
    else if (before !== c.text) reasons.push('wording changed in this PR');
  } else if (overlaps(ctx.changes.files[ctx.requirementsPath], c.line, c.line)) {
    reasons.push('wording changed in this PR');
  }
  for (const t of c.tests) {
    if (t.file && overlaps(ctx.changes.files[t.file], t.startLine, t.endLine)) {
      reasons.push(`test "${t.name}" changed`);
    }
  }
  for (const range of c.code) {
    const changed = ctx.changes.files[range.file];
    if (changed !== undefined && (changed === 'all' || range.lines.some((l) => changed.includes(l)))) {
      reasons.push(`code it runs changed (${range.file})`);
      break;
    }
  }
  return reasons;
}

export function decideGate(criteria: CriterionResult[], blockOnWeak: boolean): GateResult {
  const blocking: GateResult['blocking'] = [];
  const notBlocking: GateResult['notBlocking'] = [];
  for (const c of criteria) {
    let reason: string | undefined;
    const addedOrChanged = c.touchReasons.some((r) => r === 'added in this PR' || r === 'wording changed in this PR');
    if (c.status === 'reverify') reason = 'its meaning changed and no linked test proves the new wording';
    else if (c.touched && c.status === 'failing') reason = 'a linked test fails';
    else if (c.touched && c.status === 'untested' && addedOrChanged) reason = 'added or changed in this PR with no linked test';
    else if (c.touched && c.status === 'weak' && blockOnWeak && !weakOnlyFromAi(c.evidence)) reason = 'Weak, and this repo blocks on deterministic Weak';
    if (reason) {
      c.blocking = true;
      c.blockReason = reason;
      blocking.push({ id: c.id, status: c.status, reason });
    } else if (c.status !== 'verified' && !c.touched) {
      notBlocking.push({ id: c.id, status: c.status });
    }
  }
  return { passed: blocking.length === 0, blocking, notBlocking, blockOnWeak };
}
