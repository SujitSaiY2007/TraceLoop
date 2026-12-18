// Turns a report into the terminal table and the PR comment.

import { STATUS_LABEL, type CriterionResult, type Evidence, type Report, type Status } from './types.js';

export const STATUS_ICON: Record<Status, string> = {
  verified: '🟢',
  weak: '🟡',
  failing: '🔴',
  untested: '⚪',
  reverify: '🟣',
};

const ORDER: Record<Status, number> = { failing: 0, reverify: 1, untested: 2, weak: 3, verified: 4 };

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Short wording for a criterion: the part after "THE SYSTEM SHALL". */
export function shortPromise(text: string): string {
  const m = /THE SYSTEM\s+(?:SHALL|SHOULD|MUST|WILL)\s+(?:NOT\s+)?(.*)$/i.exec(text);
  const action = m ? m[1]!.replace(/\.$/, '') : text;
  const when = /^WHEN\s+(.*?),\s*THE SYSTEM/i.exec(text);
  const negated = /THE SYSTEM\s+(?:SHALL|SHOULD|MUST|WILL)\s+NOT\s/i.test(text) ? 'not ' : '';
  const out = `${negated}${action}${when ? ` (when ${when[1]})` : ''}`;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** The single most useful line of evidence for a criterion. */
export function headlineEvidence(c: CriterionResult): string {
  const problems = c.evidence.filter((e) => e.severity === 'problem' && e.deterministic);
  const pick = (kinds: Evidence['kind'][]) => problems.filter((e) => kinds.includes(e.kind));
  if (c.status === 'untested') return 'no linked test';
  if (c.status === 'reverify' && c.drift) {
    const change = c.drift.changes.map((ch) => ch.label).join('; ');
    const stale = c.drift.staleLines.slice(0, 2).map((s) => `${s.file}:${s.line}`);
    return `wording changed ${change}${stale.length ? `; ${stale.join(', ')} still ${stale.length > 1 ? 'hold' : 'holds'} the old value` : '; no linked test was updated'}`;
  }
  const order: Evidence['kind'][][] = [
    ['test-failed'],
    ['stale-code'],
    ['no-assertions', 'trivial-assertions', 'swallowed-assertions', 'test-skipped'],
    ['mutant-survived', 'mutants-unchecked'],
    ['renumbered'],
  ];
  for (const kinds of order) {
    const found = pick(kinds);
    if (found.length > 0) {
      const e = found[0]!;
      return `${e.message}${e.at && !e.message.includes(e.at) ? ` (${e.at})` : ''}${found.length > 1 ? ` (+${found.length - 1} more)` : ''}`;
    }
  }
  const ai = c.evidence.find((e) => e.kind === 'ai' && e.severity === 'problem');
  if (ai) return `AI (citations checked): ${ai.message}`;
  const passed = c.tests.filter((t) => t.outcome === 'passed').length;
  const killed = c.evidence.find((e) => e.kind === 'mutants-killed');
  return `${passed} test${passed === 1 ? '' : 's'} pass${passed === 1 ? 'es' : ''}${killed ? `; ${killed.message}` : ''}`;
}

export function renderTable(report: Report): string {
  const rows = report.criteria.map((c) => [c.id, STATUS_LABEL[c.status], clip(shortPromise(c.text), 52), clip(headlineEvidence(c), 70)]);
  const head = ['ID', 'Status', 'Promise', 'Evidence'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (cells: string[]) => cells.map((cell, i) => cell.padEnd(widths[i]!)).join('  ');
  const s = report.summary;
  const out = [
    `TraceLoop: ${s.kept} of ${s.total} promises kept`,
    `  ${(['verified', 'weak', 'failing', 'untested', 'reverify'] as Status[]).map((st) => `${STATUS_LABEL[st]} ${s.byStatus[st]}`).join(' · ')}`,
    '',
    line(head),
    line(widths.map((w) => '-'.repeat(w))),
    ...rows.map(line),
    '',
    report.mutation.available
      ? `Mutation evidence: ${report.mutation.killed} of ${report.mutation.mutants} mutants caught (${report.mutation.score}%)`
      : `${report.mutation.reason ?? 'No mutation evidence'}`.replace(/^no mutation evidence/, 'No mutation evidence'),
    `Check: ${report.gate.passed ? 'passed' : `failed (${report.gate.blocking.map((b) => b.id).join(', ')})`}`,
  ];
  for (const w of report.warnings) out.push(`Warning: ${w}`);
  return out.join('\n');
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function row(c: CriterionResult, links?: (c: CriterionResult) => string): string {
  const id = links ? `[${c.id}](${links(c)})` : c.id;
  return `| ${id} | ${escapeCell(clip(shortPromise(c.text), 70))} | ${STATUS_ICON[c.status]} ${STATUS_LABEL[c.status]} | ${escapeCell(clip(headlineEvidence(c), 140))} |`;
}

export interface MarkdownOptions {
  /** Hidden marker that lets the Action find and update its own comment. */
  marker?: string;
  title?: string;
  dashboardUrl?: string;
}

export const COMMENT_MARKER = '<!-- traceloop:report -->';

export function renderMarkdown(report: Report, options: MarkdownOptions = {}): string {
  const s = report.summary;
  const touched = report.criteria.filter((c) => c.touched);
  const title = options.title ?? 'TraceLoop';
  const out: string[] = [options.marker ?? COMMENT_MARKER];
  out.push(`### ${title}: ${s.kept} of ${s.total} promises kept${report.run.pr !== undefined ? ` · this PR touches ${touched.length}` : ''}`);
  out.push('');

  const g = report.gate;
  if (g.passed) {
    out.push(touched.length > 0 ? '✅ **Check passed:** every promise this PR touches is kept or only advisory.' : '✅ **Check passed:** this PR touches no promise that is broken.');
  } else {
    const reasons = g.blocking.map((b) => `${b.id} (${b.reason})`).join('; ');
    out.push(`❌ **Check failed:** ${reasons}.`);
  }
  out.push('');

  const featured = report.criteria
    .filter((c) => c.touched || c.status !== 'verified')
    .sort((a, b) => Number(b.touched) - Number(a.touched) || ORDER[a.status] - ORDER[b.status]);
  const shown = featured.filter((c) => c.touched || c.status !== 'untested').slice(0, 25);
  if (shown.length > 0) {
    out.push('| ID | Promise | Status | Evidence |', '|---|---|---|---|');
    for (const c of shown) out.push(row(c));
    out.push('');
  }

  if (g.notBlocking.length > 0) {
    const byStatus = new Map<Status, string[]>();
    for (const nb of g.notBlocking) byStatus.set(nb.status, [...(byStatus.get(nb.status) ?? []), nb.id]);
    const parts = [...byStatus.entries()].map(([st, ids]) => `${ids.length} ${STATUS_LABEL[st]} (${ids.slice(0, 6).join(', ')}${ids.length > 6 ? ', …' : ''})`);
    out.push(`**Not blocking:** ${parts.join(', ')}, which this PR does not touch.`);
    out.push('');
  }

  const ai = report.criteria.flatMap((c) => c.evidence.filter((e) => e.kind === 'ai').map((e) => ({ c, e })));
  if (ai.length > 0) {
    out.push('<details><summary>AI notes (advice only; never blocks)</summary>', '');
    for (const { c, e } of ai.slice(0, 10)) {
      const ok = e.data?.citationsOk === true;
      out.push(`- **${c.id}** ${ok ? '(citations checked)' : '(unverified: a cited line is missing or holds no assertion)'}: ${e.message}`);
    }
    out.push('', '</details>', '');
  }

  if (report.suggestions.length > 0) {
    out.push('<details><summary>Link suggestions (never applied automatically)</summary>', '');
    for (const sg of report.suggestions.slice(0, 10)) {
      out.push(
        sg.basis === 'literal'
          ? `- "${sg.test}" checks code holding ${/^\d/.test(sg.literal ?? '') ? sg.literal : `"${sg.literal}"`}, the value **${sg.criterion}** names, and ${sg.criterion} has no tests yet. Add \`${sg.criterion}\` to its name if it proves that promise.`
          : `- "${sg.test}" catches the same code changes as the tests of **${sg.criterion}** (${Math.round(sg.overlap * 100)}% overlap). Add \`${sg.criterion}\` to its name if it proves that promise.`,
      );
    }
    out.push('', '</details>', '');
  }

  out.push(`<details><summary>All ${s.total} promises</summary>`, '', '| ID | Promise | Status | Evidence |', '|---|---|---|---|');
  for (const c of report.criteria) out.push(row(c));
  out.push('', '</details>', '');

  const m = report.mutation;
  const mutationLine = m.available ? `mutation evidence: ${m.killed} of ${m.mutants} mutants caught (${m.score}%)` : 'no mutation evidence';
  const dash = options.dashboardUrl ? ` · [Promise Map](${options.dashboardUrl})` : '';
  out.push(`<sub>TraceLoop ${report.tool.version} · ${mutationLine} · deterministic checks decide, AI only explains${dash}</sub>`);
  return out.join('\n');
}
