#!/usr/bin/env node
// traceloop check  — check a repo's promises from its test results
// traceloop bench  — score TraceLoop against a trap repo's labels.yml

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { renderBench, renderBenchMarkdown } from './bench.js';
import { runBench } from './benchRunner.js';
import { runCheck } from './check.js';
import { diskReader, expandGlobs } from './files.js';
import { renderMarkdown, renderTable } from './render.js';

const HELP = `TraceLoop: proves, from real test runs, that every acceptance criterion is kept.

Usage:
  traceloop check --requirements requirements.md --junit "reports/*.xml" [options]

Options for check:
  --root <dir>            project root that test paths are relative to (default: .)
  --mutation <file>       Stryker mutation.json (JS and TS) for mutation evidence
  --base-requirements <f> requirements.md as it was before, to catch drift
  --json <file>           write report.json
  --markdown <file>       write the PR comment as Markdown
  --fail-on-gate          exit 1 when the merge check fails

  traceloop bench --trap examples/trap-repo [--no-mutation] [--json bench.json] [--markdown bench.md]
`;

function fail(message: string): never {
  process.stderr.write(`traceloop: ${message}\n`);
  process.exit(2);
}

function write(path: string, text: string) {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, text);
}

async function main(argv: string[]) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(HELP);
    return;
  }
  if (command === 'check') {
    const { values } = parseArgs({
      args: rest,
      options: {
        requirements: { type: 'string', default: 'requirements.md' },
        junit: { type: 'string', default: 'junit.xml' },
        root: { type: 'string', default: '.' },
        mutation: { type: 'string' },
        'base-requirements': { type: 'string' },
        json: { type: 'string' },
        markdown: { type: 'string' },
        'fail-on-gate': { type: 'boolean', default: false },
      },
    });
    const root = resolve(values.root!);
    const junitFiles = expandGlobs(values.junit!, process.cwd());
    if (junitFiles.length === 0) fail(`no JUnit file matches "${values.junit}"`);
    let requirementsText: string;
    try {
      requirementsText = readFileSync(values.requirements!, 'utf8');
    } catch {
      fail(`cannot read ${values.requirements}`);
    }
    let report;
    try {
      report = runCheck({
        requirements: { path: values.requirements!, text: requirementsText },
        junit: junitFiles.map((path) => ({ path, text: readFileSync(path, 'utf8') })),
        readFile: diskReader(root),
        ...(values.mutation ? { mutation: { path: values.mutation, text: readFileSync(values.mutation, 'utf8') } } : {}),
        ...(values['base-requirements'] ? { baseRequirements: { path: values.requirements!, text: readFileSync(values['base-requirements'], 'utf8') } } : {}),
      });
    } catch (err) {
      fail((err as Error).message);
    }
    process.stdout.write(`${renderTable(report)}\n`);
    if (values.json) write(values.json, `${JSON.stringify(report, null, 2)}\n`);
    if (values.markdown) write(values.markdown, `${renderMarkdown(report)}\n`);
    if (values['fail-on-gate'] && !report.gate.passed) process.exit(1);
    return;
  }
  if (command === 'bench') {
    const { values } = parseArgs({
      args: rest,
      options: {
        trap: { type: 'string', default: 'examples/trap-repo' },
        'no-mutation': { type: 'boolean', default: false },
        json: { type: 'string' },
        markdown: { type: 'string' },
      },
    });
    const { result } = await runBench({
      trapDir: values.trap!,
      mutation: !values['no-mutation'],
      log: (line) => process.stderr.write(`  ${line}\n`),
    });
    process.stdout.write(`${renderBench(result)}\n`);
    if (values.json) write(values.json, `${JSON.stringify(result, null, 2)}\n`);
    if (values.markdown) write(values.markdown, `${renderBenchMarkdown(result)}\n`);
    return;
  }
  fail(`unknown command "${command}". Run traceloop --help.`);
}

main(process.argv.slice(2)).catch((err) => fail((err as Error).stack ?? String(err)));
