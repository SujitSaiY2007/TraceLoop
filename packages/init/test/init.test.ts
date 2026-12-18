import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { parseRequirements } from '../../engine/src/parseRequirements.js';
import { detectProject, parseGitHubRemote, type RepoReader } from '../src/detect.js';
import { planInit, type InitOptions } from '../src/plan.js';
import { runInit, runNew } from '../src/run.js';
import { starterProject } from '../src/template.js';

const OPTS: InitOptions = { ref: 'main', mutation: true, dashboard: true };

function fakeRepo(files: Record<string, string>): RepoReader {
  return {
    read: (p) => files[p],
    exists: (p) => p in files || Object.keys(files).some((f) => f.startsWith(`${p}/`)),
  };
}

const vitestRepo = fakeRepo({
  'package.json': JSON.stringify({ name: 'shelflife', scripts: { test: 'vitest run' }, devDependencies: { vitest: '^5', typescript: '^6' } }),
  'package-lock.json': '{}',
  'tsconfig.json': '{}',
  'src/index.ts': '',
});

type Step = { name?: string; uses?: string; run?: string; with?: Record<string, string>; env?: Record<string, string> };
function steps(yamlText: string): Step[] {
  const wf = parse(yamlText) as { jobs: Record<string, { steps: Step[] }> };
  return Object.values(wf.jobs)[0]!.steps;
}
const file = (plan: ReturnType<typeof planInit>, path: string) => plan.files.find((f) => f.path === path)?.content;

describe('traceloop init plan', () => {
  test('REQ-7.1 the workflow runs tests with JUnit, then Stryker, then the TraceLoop Action', () => {
    const info = detectProject(vitestRepo, { remote: 'https://github.com/SujitSaiY2007/ShelfLife.git' });
    const plan = planInit(info, OPTS, 'shelflife');
    const s = steps(file(plan, '.github/workflows/traceloop.yml')!);
    const names = s.map((x) => x.uses ?? x.name ?? x.run);
    const tests = s.findIndex((x) => x.run?.includes('--reporter=junit'));
    const stryker = s.findIndex((x) => x.run === 'npx stryker run');
    const action = s.findIndex((x) => x.uses === 'SujitSaiY2007/TraceLoop@main');
    expect(tests, names.join(' | ')).toBeGreaterThan(-1);
    expect(stryker).toBeGreaterThan(tests);
    expect(action).toBeGreaterThan(stryker);
    expect(s[tests]!.run).toContain('--outputFile.junit=reports/junit.xml');
    expect(s[action]!.with).toMatchObject({ junit: 'reports/junit.xml', mutation: 'reports/mutation/mutation.json', requirements: 'requirements.md' });
    // test failures still fail the job, after TraceLoop has reported
    expect(s[s.length - 1]!.run).toBe('exit 1');
    const stryk = JSON.parse(file(plan, 'stryker.config.json')!);
    expect(stryk).toMatchObject({ testRunner: 'vitest', coverageAnalysis: 'perTest', disableBail: true, jsonReporter: { fileName: 'reports/mutation/mutation.json' } });
    expect(stryk.mutate[0]).toBe('src/**/*.{ts,tsx,js,jsx,mts}');
    expect(plan.install).toBe('npm install --save-dev @stryker-mutator/core @stryker-mutator/vitest-runner');
    expect(file(plan, 'requirements.md')).toContain('- REQ-1.1 WHEN');
    expect(parseRequirements(file(plan, 'requirements.md')!).criteria.map((c) => c.id)).toEqual(['REQ-1.1']);
  });

  test('REQ-7.1 --no-mutation leaves out Stryker and its packages', () => {
    const plan = planInit(detectProject(vitestRepo), { ...OPTS, mutation: false }, 'x');
    expect(file(plan, 'stryker.config.json')).toBeUndefined();
    expect(file(plan, '.github/workflows/traceloop.yml')).not.toContain('stryker');
    expect(plan.install).toBeUndefined();
  });

  test('REQ-7.2 pnpm + Jest repos get pnpm commands and a jest-junit report', () => {
    const repo = fakeRepo({
      'package.json': JSON.stringify({ devDependencies: { jest: '^30', '@stryker-mutator/core': '^10' } }),
      'pnpm-lock.yaml': '',
      '.nvmrc': '22',
      'lib/a.js': '',
    });
    const info = detectProject(repo);
    expect(info).toMatchObject({ packageManager: 'pnpm', runner: 'jest', typescript: false, node: { file: '.nvmrc' } });
    const plan = planInit(info, OPTS, 'x');
    const s = steps(file(plan, '.github/workflows/traceloop.yml')!);
    expect(s.some((x) => x.uses === 'pnpm/action-setup@v4')).toBe(true);
    expect(s.find((x) => x.uses === 'actions/setup-node@v5')!.with).toMatchObject({ 'node-version-file': '.nvmrc', cache: 'pnpm' });
    expect(s.some((x) => x.run === 'pnpm install --frozen-lockfile')).toBe(true);
    const t = s.find((x) => x.name?.startsWith('Tests'))!;
    expect(t.run).toBe('pnpm exec jest --ci --reporters=default --reporters=jest-junit');
    expect(t.env).toMatchObject({ JEST_JUNIT_OUTPUT_DIR: 'reports', JEST_JUNIT_OUTPUT_NAME: 'junit.xml' });
    expect(s.some((x) => x.run === 'pnpm exec stryker run')).toBe(true);
    expect(plan.install).toBe('pnpm add -D jest-junit @stryker-mutator/jest-runner');
    expect(JSON.parse(file(plan, 'stryker.config.json')!).mutate[0]).toBe('lib/**/*.{js,jsx,mjs,cjs}');
  });

  test('REQ-7.2 node:test repos get a JUnit reporter and no Stryker; unknown runners get a warning', () => {
    const node = detectProject(fakeRepo({ 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }) }));
    expect(node.runner).toBe('node');
    const plan = planInit(node, OPTS, 'x');
    const yml = file(plan, '.github/workflows/traceloop.yml')!;
    expect(yml).toContain('--test-reporter=junit --test-reporter-destination=reports/junit.xml');
    expect(yml).not.toContain('cache:'); // no lockfile, so no setup-node cache
    expect(yml).toContain('run: npm install');
    expect(yml).not.toContain('stryker');
    expect(plan.warnings.join(' ')).toContain('Vitest or Jest');
    const unknown = planInit(detectProject(fakeRepo({ 'package.json': '{}' })), OPTS, 'x');
    expect(unknown.warnings.join(' ')).toContain('JUnit XML');
  });

  test('REQ-7.4 a GitHub remote gives the dashboard workflow and the Pages link', () => {
    expect(parseGitHubRemote('git@github.com:SujitSaiY2007/SplitFair.git')).toEqual({ owner: 'SujitSaiY2007', name: 'SplitFair' });
    expect(parseGitHubRemote('http://local_proxy@127.0.0.1:1234/git/x/y')).toBeUndefined();
    const info = detectProject(vitestRepo, { remote: 'https://github.com/SujitSaiY2007/SplitFair', defaultBranch: 'main' });
    const plan = planInit(info, OPTS, 'splitfair');
    expect(plan.dashboardUrl).toBe('https://sujitsaiy2007.github.io/SplitFair/');
    const s = steps(file(plan, '.github/workflows/traceloop.yml')!);
    expect(s.find((x) => x.uses?.startsWith('SujitSaiY2007/TraceLoop@'))!.with!['dashboard-url']).toBe('https://sujitsaiy2007.github.io/SplitFair/');
    const dash = parse(file(plan, '.github/workflows/traceloop-dashboard.yml')!) as {
      on: { workflow_run: { workflows: string[] } };
      permissions: Record<string, string>;
      jobs: { 'promise-map': { uses: string } };
    };
    expect(dash.on.workflow_run.workflows).toEqual(['traceloop']);
    expect(dash.permissions).toEqual({ contents: 'read', pages: 'write', 'id-token': 'write' });
    expect(dash.jobs['promise-map'].uses).toBe('SujitSaiY2007/TraceLoop/.github/workflows/promise-map.yml@main');
    // the reusable workflow it calls exists in this repo
    expect(existsSync(join(__dirname, '../../../.github/workflows/promise-map.yml'))).toBe(true);
    const off = planInit(detectProject(vitestRepo), { ...OPTS, dashboard: false }, 'x');
    expect(file(off, '.github/workflows/traceloop-dashboard.yml')).toBeUndefined();
  });
});

describe('traceloop init on disk', () => {
  const dirs: string[] = [];
  const tmp = () => {
    const d = mkdtempSync(join(tmpdir(), 'traceloop-init-'));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const run = { ref: 'main', mutation: true, dashboard: true, force: false, dryRun: false, install: false };

  test('REQ-7.3 existing files are kept, --force replaces them but never requirements.md', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { vitest: '^5' } }));
    writeFileSync(join(dir, 'requirements.md'), '# mine\n- REQ-9.1 keep me\n');
    mkdirSync(join(dir, '.github/workflows'), { recursive: true });
    writeFileSync(join(dir, '.github/workflows/traceloop.yml'), 'custom: true\n');
    writeFileSync(join(dir, '.gitignore'), 'node_modules\nreports\n');
    const log: string[] = [];
    const first = runInit(dir, run, (l) => log.push(l));
    expect(first.skipped).toEqual(['.github/workflows/traceloop.yml', 'requirements.md']);
    expect(readFileSync(join(dir, '.github/workflows/traceloop.yml'), 'utf8')).toBe('custom: true\n');
    expect(readFileSync(join(dir, 'requirements.md'), 'utf8')).toContain('REQ-9.1 keep me');
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('node_modules\nreports\n# TraceLoop\n.stryker-tmp/\n');
    expect(log.join('\n')).toContain('next: npm install --save-dev @stryker-mutator/core @stryker-mutator/vitest-runner');

    const forced = runInit(dir, { ...run, force: true }, () => {});
    expect(forced.skipped).toEqual(['requirements.md']);
    expect(readFileSync(join(dir, '.github/workflows/traceloop.yml'), 'utf8')).toContain('SujitSaiY2007/TraceLoop@main');
    expect(readFileSync(join(dir, 'requirements.md'), 'utf8')).toContain('REQ-9.1 keep me');
    // .gitignore lines are added once
    expect(readFileSync(join(dir, '.gitignore'), 'utf8').match(/stryker-tmp/g)).toHaveLength(1);
  });

  test('REQ-7.3 --dry-run writes nothing', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'package.json'), '{}');
    const r = runInit(dir, { ...run, dryRun: true }, () => {});
    expect(r.written).toContain('.github/workflows/traceloop.yml');
    expect(existsSync(join(dir, '.github'))).toBe(false);
    expect(existsSync(join(dir, '.gitignore'))).toBe(false);
  });

  test('REQ-7.5 traceloop new makes a starter whose tests name every promise', () => {
    const files = starterProject('demo');
    const req = parseRequirements(files.find((f) => f.path === 'requirements.md')!.content);
    const tests = files.find((f) => f.path === 'test/discount.test.ts')!.content;
    expect(req.criteria.length).toBeGreaterThan(0);
    for (const c of req.criteria) expect(tests).toContain(`test('${c.id} `);

    const dir = join(tmp(), 'My App');
    const r = runNew(dir, run, () => {});
    expect(r.info.runner).toBe('vitest');
    expect(existsSync(join(dir, 'src/discount.ts'))).toBe(true);
    expect(readFileSync(join(dir, 'requirements.md'), 'utf8')).toContain('REQ-1.2');
    expect(readFileSync(join(dir, '.github/workflows/traceloop.yml'), 'utf8')).toContain('npx stryker run');
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name).toBe('my-app');
    expect(() => runNew(dir, run, () => {})).toThrow('not empty');
  });
});
