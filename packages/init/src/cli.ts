#!/usr/bin/env node
// npx traceloop init        add TraceLoop to the JS/TS repo in this folder
// npx traceloop new <dir>   start a new project with TraceLoop already wired in

import { parseArgs } from 'node:util';
import { runInit, runNew } from './run.js';

const HELP = `TraceLoop setup: passing tests aren't proof. TraceLoop is.

Usage:
  traceloop init [dir]      add TraceLoop to an existing JS/TS repo (default: .)
  traceloop new <dir>       create a starter TypeScript project with TraceLoop wired in

What init adds:
  .github/workflows/traceloop.yml            tests -> JUnit, Stryker mutation run, the TraceLoop check
  .github/workflows/traceloop-dashboard.yml  Promise Map on GitHub Pages
  requirements.md                            starter promises (never overwritten)
  stryker.config.json                        mutation evidence (Vitest or Jest)
  devDependencies it needs (jest-junit, Stryker) via your package manager

Options:
  --ref <ref>        TraceLoop version the workflows use (default: main)
  --no-mutation      leave out Stryker
  --no-dashboard     leave out the Pages dashboard workflow
  --no-install       print the install command instead of running it
  --force            replace generated files that already exist (never requirements.md)
  --dry-run          show what would change, write nothing
`;

function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ref: { type: 'string', default: 'main' },
      'no-mutation': { type: 'boolean', default: false },
      'no-dashboard': { type: 'boolean', default: false },
      'no-install': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, dir] = positionals;
  if (values.help || !command || command === 'help') {
    process.stdout.write(HELP);
    return;
  }
  const opts = {
    ref: values.ref!,
    mutation: !values['no-mutation'],
    dashboard: !values['no-dashboard'],
    install: !values['no-install'],
    force: values.force!,
    dryRun: values['dry-run']!,
  };
  if (command === 'init') runInit(dir ?? '.', opts);
  else if (command === 'new') {
    if (!dir) throw new Error('traceloop new needs a folder name, e.g. traceloop new my-app');
    runNew(dir, opts);
  } else throw new Error(`unknown command "${command}". Run traceloop --help.`);
}

try {
  main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`traceloop: ${(err as Error).message}\n`);
  process.exit(2);
}
