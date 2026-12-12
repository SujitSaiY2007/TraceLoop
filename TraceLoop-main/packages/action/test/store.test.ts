import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { Report } from '@traceloop/engine';
import { writeReportFiles } from '../src/store.js';

const report = (kept: number, at: string, extra: Partial<Report['run']> = {}): Report =>
  ({
    schema: 'traceloop/report@1',
    generatedAt: at,
    tool: { name: 'traceloop', version: '0.1.0' },
    run: { sha: 'abcdef1234567', ...extra },
    summary: { total: 26, kept, touched: 0, byStatus: { verified: kept, weak: 0, failing: 0, untested: 26 - kept, reverify: 0 } },
    gate: { passed: true, blocking: [], notBlocking: [], blockOnWeak: false },
  }) as unknown as Report;

test('the data branch keeps every run, the latest main report and a history index', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tl-store-'));
  writeReportFiles(dir, { name: 'traceloop', report: report(8, '2026-12-11T10:00:00.000Z', { pr: 4 }), onDefaultBranch: false });
  const files = writeReportFiles(dir, { name: 'traceloop', report: report(11, '2026-12-11T11:00:00.000Z', { branch: 'main' }), onDefaultBranch: true });
  expect(files).toEqual([
    'traceloop/reports/2026-12-11T11-00-00-000Z-abcdef1.json',
    'traceloop/latest.json',
    'traceloop/index.json',
  ]);
  const index = JSON.parse(readFileSync(join(dir, 'traceloop/index.json'), 'utf8'));
  expect(index.map((e: { kept: number; pr?: number }) => [e.kept, e.pr])).toEqual([
    [8, 4],
    [11, undefined],
  ]);
  expect(JSON.parse(readFileSync(join(dir, 'traceloop/prs/4.json'), 'utf8')).summary.kept).toBe(8);
});
