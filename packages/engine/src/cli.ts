#!/usr/bin/env node
// traceloop check  — check a repo's promises from its test results
// traceloop bench  — score TraceLoop against a trap repo's labels.yml

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { renderBench, renderBenchMarkdown } from './bench.js';
import { runBench } from './benchRunner.js';
import { renderDemoSummary, runDemos } from './demoRunner.js';
import { runCheck } from './check.js';
import { explainReport, makeAsk, type AiCache } from './explain.js';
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
  --ai-cache <file>       AI answers cache (read and updated). The AI explainer runs
                          only when GEMINI_API_KEY (free) or ANTHROPIC_API_KEY is set.
  --ai-model <id>         model for the AI explainer (default gemini-3.5-flash-lite; claude-opus-5-5 with ANTHROPIC_API_KEY)

  traceloop bench --trap examples/trap-repo [--no-mutation] [--json bench.json] [--markdown bench.md]
  traceloop demo  --trap examples/trap-repo --out docs/demo [--no-mutation]
`;

/** GEMINI_API_KEY (free tier) first, then ANTHROPIC_API_KEY. */
function llmFromEnv(model?: string) {
  if (process.env.GEMINI_API_KEY) return makeAsk('gemini', process.env.GEMINI_API_KEY, model);
  if (process.env.ANTHROPIC_API_KEY) return makeAsk('anthropic', process.env.ANTHROPIC_API_KEY, model, process.env.ANTHROPIC_BASE_URL);
  return undefined;
}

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
        'ai-cache': { type: 'string' },
        'ai-model': { type: 'string' },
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
        root,
        ...(values.mutation ? { mutation: { path: values.mutation, text: readFileSync(values.mutation, 'utf8') } } : {}),
        ...(values['base-requirements'] ? { baseRequirements: { path: values.requirements!, text: readFileSync(values['base-requirements'], 'utf8') } } : {}),
      });
    } catch (err) {
      fail((err as Error).message);
    }
    const llm = llmFromEnv(values['ai-model']);
    let cache: AiCache = {};
    if (values['ai-cache']) {
      try {
        cache = JSON.parse(readFileSync(values['ai-cache'], 'utf8')) as AiCache;
      } catch {
        cache = {};
      }
    }
    await explainReport(report, {
      ...(llm ? { ask: llm.ask, model: llm.model, minIntervalMs: llm.minIntervalMs } : {}),
      readFile: diskReader(root),
      cache,
    });
    if (llm && values['ai-cache']) write(values['ai-cache'], `${JSON.stringify(cache, null, 2)}\n`);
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
    const benchLlm = llmFromEnv();
    const { result } = await runBench({
      trapDir: values.trap!,
      mutation: !values['no-mutation'],
      ...(benchLlm ? { ask: benchLlm.ask, model: benchLlm.model, minIntervalMs: benchLlm.minIntervalMs } : {}),
      log: (line) => process.stderr.write(`  ${line}\n`),
    });
    process.stdout.write(`${renderBench(result)}\n`);
    if (values.json) write(values.json, `${JSON.stringify(result, null, 2)}\n`);
    if (values.markdown) write(values.markdown, `${renderBenchMarkdown(result)}\n`);
    return;
  }
  if (command === 'demo') {
    const { values } = parseArgs({
      args: rest,
      options: { trap: { type: 'string', default: 'examples/trap-repo' }, out: { type: 'string', default: 'docs/demo' }, 'no-mutation': { type: 'boolean', default: false } },
    });
    const results = runDemos({ trapDir: values.trap!, mutation: !values['no-mutation'], log: (l) => process.stderr.write(`  ${l}\n`) });
    for (const r of results) {
      write(resolve(values.out!, r.spec.file.replace('.yml', '.md')), `${r.markdown}\n`);
      write(resolve(values.out!, r.spec.file.replace('.yml', '.json')), `${JSON.stringify(r.report, null, 2)}\n`);
    }
    write(resolve(values.out!, 'README.md'), `${renderDemoSummary(results)}\n`);
    if (results.some((r) => !r.matches)) process.exit(1);
    return;
  }
  fail(`unknown command "${command}". Run traceloop --help.`);
}

main(process.argv.slice(2)).catch((err) => fail((err as Error).stack ?? String(err)));
