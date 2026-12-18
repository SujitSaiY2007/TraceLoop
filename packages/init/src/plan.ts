// Turns what detect.ts found into the files `traceloop init` writes.

import { supportsMutation, type ProjectInfo } from './detect.js';

export const TRACELOOP_REPO = 'SujitSaiY2007/TraceLoop';

export interface InitOptions {
  /** Git ref of TraceLoop that the workflows use (branch, tag or SHA). */
  ref: string;
  mutation: boolean;
  dashboard: boolean;
}

export interface PlannedFile {
  path: string;
  content: string;
}

export interface Plan {
  files: PlannedFile[];
  /** Lines to add to .gitignore when missing. */
  gitignore: string[];
  /** Command that installs missing devDependencies, if any. */
  install?: string;
  dashboardUrl?: string;
  warnings: string[];
}

const JUNIT = 'reports/junit.xml';
const MUTATION = 'reports/mutation/mutation.json';

function exec(info: ProjectInfo): string {
  return { npm: 'npx', pnpm: 'pnpm exec', yarn: 'yarn', bun: 'bunx' }[info.packageManager];
}

function installCommand(info: ProjectInfo): string {
  switch (info.packageManager) {
    case 'pnpm':
      return info.hasLockfile ? 'pnpm install --frozen-lockfile' : 'pnpm install';
    case 'yarn':
      if (!info.hasLockfile) return 'yarn install';
      return info.yarnBerry ? 'yarn install --immutable' : 'yarn install --frozen-lockfile';
    case 'bun':
      return info.hasLockfile ? 'bun install --frozen-lockfile' : 'bun install';
    default:
      return info.hasLockfile ? 'npm ci' : 'npm install';
  }
}

export function addDevDepsCommand(info: ProjectInfo, deps: string[]): string {
  const list = deps.join(' ');
  switch (info.packageManager) {
    case 'pnpm':
      return `pnpm add -D ${list}`;
    case 'yarn':
      return `yarn add -D ${list}`;
    case 'bun':
      return `bun add -d ${list}`;
    default:
      return `npm install --save-dev ${list}`;
  }
}

/** The test step: runs the suite and writes JUnit XML where TraceLoop reads it. */
export function testStep(info: ProjectInfo): { run: string; env?: Record<string, string> } {
  const x = exec(info);
  switch (info.runner) {
    case 'vitest':
      return { run: `${x} vitest run --reporter=default --reporter=junit --outputFile.junit=${JUNIT}` };
    case 'jest':
      return {
        run: `${x} jest --ci --reporters=default --reporters=jest-junit`,
        env: { JEST_JUNIT_OUTPUT_DIR: 'reports', JEST_JUNIT_OUTPUT_NAME: 'junit.xml', JEST_JUNIT_ADD_FILE_ATTRIBUTE: 'true' },
      };
    case 'node':
      return { run: `node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=${JUNIT}` };
    default:
      return { run: `${info.packageManager === 'npm' ? 'npm' : info.packageManager} test   # TODO: make your test runner write JUnit XML to ${JUNIT}` };
  }
}

function setupSteps(info: ProjectInfo): string {
  const lines: string[] = [];
  if (info.packageManager === 'pnpm') lines.push('      - uses: pnpm/action-setup@v4');
  if (info.packageManager === 'bun') lines.push('      - uses: oven-sh/setup-bun@v2');
  lines.push('      - uses: actions/setup-node@v5', '        with:');
  if ('file' in info.node) lines.push(`          node-version-file: ${info.node.file}`);
  else lines.push(`          node-version: ${info.node.version}`);
  if (info.hasLockfile && info.packageManager !== 'bun') lines.push(`          cache: ${info.packageManager}`);
  if (info.packageManager === 'yarn' && info.yarnBerry) lines.push('      - run: corepack enable');
  lines.push(`      - run: ${installCommand(info)}`);
  return lines.join('\n');
}

export function dashboardUrl(info: ProjectInfo): string | undefined {
  return info.repo ? `https://${info.repo.owner.toLowerCase()}.github.io/${info.repo.name}/` : undefined;
}

export function checkWorkflow(info: ProjectInfo, opts: InitOptions): string {
  const test = testStep(info);
  const mutation = opts.mutation && supportsMutation(info);
  const url = opts.dashboard ? dashboardUrl(info) : undefined;
  const env = test.env
    ? `\n        env:\n${Object.entries(test.env).map(([k, v]) => `          ${k}: ${v}`).join('\n')}`
    : '';
  const mutationStep = mutation
    ? `
      # Mutation evidence: proves the linked tests catch real bugs, not just run the code.
      - name: Mutation testing (Stryker)
        if: \${{ !cancelled() }}
        run: ${exec(info)} stryker run
        continue-on-error: true
`
    : '';
  return `name: traceloop
# Added by \`traceloop init\`. On every PR, TraceLoop checks each promise in
# requirements.md against real test results and posts one comment saying which
# promises the PR kept, broke or changed. Docs: https://github.com/${TRACELOOP_REPO}
on:
  pull_request:
  push:
    branches: [${info.defaultBranch}]
  workflow_dispatch: {}

permissions:
  contents: write        # reports on the traceloop-data branch
  pull-requests: write   # the PR comment

concurrency:
  group: traceloop-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  traceloop:
    name: TraceLoop
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0   # full history, so TraceLoop can see what the PR changed
${setupSteps(info)}
      - name: Tests (JUnit report for TraceLoop)
        id: tests
        run: ${test.run}${env}
        continue-on-error: true
${mutationStep}
      - name: TraceLoop
        uses: ${TRACELOOP_REPO}@${opts.ref}
        if: \${{ !cancelled() }}
        with:
          requirements: requirements.md
          junit: ${JUNIT}${mutation ? `\n          mutation: ${MUTATION}` : ''}${url ? `\n          dashboard-url: ${url}` : ''}
          llm-provider: gemini                          # optional AI explainer, free tier
          llm-api-key: \${{ secrets.GEMINI_API_KEY }}   # no secret = AI step skipped; AI never blocks

      - name: Fail when the tests failed
        if: \${{ steps.tests.outcome == 'failure' }}
        run: exit 1
`;
}

export function dashboardWorkflow(info: ProjectInfo, opts: InitOptions): string {
  return `name: traceloop-dashboard
# Added by \`traceloop init\`. Builds the Promise Map from the traceloop-data branch
# after each TraceLoop run on ${info.defaultBranch} and publishes it to GitHub Pages.
# One-time setting: Settings > Pages > Source: GitHub Actions.
on:
  workflow_run:
    workflows: [traceloop]
    types: [completed]
    branches: [${info.defaultBranch}]
  workflow_dispatch: {}

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  promise-map:
    uses: ${TRACELOOP_REPO}/.github/workflows/promise-map.yml@${opts.ref}
    with:
      traceloop-ref: ${opts.ref}
`;
}

export function strykerConfig(info: ProjectInfo): string {
  const config: Record<string, unknown> = {
    $schema: './node_modules/@stryker-mutator/core/schema/stryker-schema.json',
    testRunner: info.runner,
    coverageAnalysis: 'perTest',
    disableBail: true,
    ...(info.mutate.length > 0 ? { mutate: info.mutate } : {}),
    reporters: ['json', 'clear-text'],
    jsonReporter: { fileName: MUTATION },
    tempDirName: '.stryker-tmp',
    timeoutMS: 10000,
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

export function starterRequirements(projectName: string): string {
  return `# ${projectName} requirements

TraceLoop reads this file. Give every acceptance criterion an ID, then put that ID
in the name of each test that proves it, for example:

    test('REQ-1.1 adds two numbers', () => { ... })

TraceLoop checks that those tests pass, really assert something and catch
mutants, and warns when a criterion's meaning changes after its tests were written.
EARS style ("WHEN ..., THE SYSTEM SHALL ...") works well.

## REQ-1 Replace this with your first feature
Why: one line on why the feature matters.

- REQ-1.1 WHEN a user does something, THE SYSTEM SHALL respond in a way you can test.
`;
}

export function planInit(info: ProjectInfo, opts: InitOptions, projectName: string): Plan {
  const warnings: string[] = [];
  const mutation = opts.mutation && supportsMutation(info);
  if (!info.hasPackageJson) warnings.push('No package.json found. TraceLoop init is made for JS/TS projects; check the generated test step.');
  if (info.runner === 'unknown') warnings.push(`No Vitest, Jest or node:test found. Edit the test step in .github/workflows/traceloop.yml so it writes JUnit XML to ${JUNIT}.`);
  if (opts.mutation && !supportsMutation(info) && info.runner !== 'unknown') warnings.push('Mutation evidence needs Vitest or Jest, so the Stryker step was left out.');
  if (opts.dashboard && !info.repo) warnings.push('No GitHub origin remote found, so the PR comment will not link to the dashboard. Re-run init after adding the remote, or set dashboard-url by hand.');

  const files: PlannedFile[] = [
    { path: '.github/workflows/traceloop.yml', content: checkWorkflow(info, opts) },
    { path: 'requirements.md', content: starterRequirements(projectName) },
  ];
  if (opts.dashboard) files.push({ path: '.github/workflows/traceloop-dashboard.yml', content: dashboardWorkflow(info, opts) });
  if (mutation) files.push({ path: 'stryker.config.json', content: strykerConfig(info) });

  const deps = info.missingDevDeps.filter((d) => mutation || !d.startsWith('@stryker-mutator/'));
  const url = opts.dashboard ? dashboardUrl(info) : undefined;
  return {
    files,
    gitignore: ['reports/', ...(mutation ? ['.stryker-tmp/'] : [])],
    ...(deps.length > 0 ? { install: addDevDepsCommand(info, deps) } : {}),
    ...(url ? { dashboardUrl: url } : {}),
    warnings,
  };
}
