// The TraceLoop Action: runs the engine on this run's test results, keeps one PR
// comment up to date, saves the report to the data branch and sets the check.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  diskReader,
  expandGlobs,
  explainReport,
  makeAsk,
  type LlmProvider,
  type AiCache,
  parseUnifiedDiff,
  rebaseChanges,
  renderMarkdown,
  renderTable,
  runCheck,
  type Changes,
  type Report,
} from '@traceloop/engine';
import { markerFor, upsertComment } from './comment.js';
import { GitHubApi, appendSummary, getBoolean, getInput, info, readEvent, setOutput, warning } from './github.js';
import { readDataFile, saveReport } from './store.js';

function git(args: string[], cwd: string): string | undefined {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

function ensureCommit(sha: string, cwd: string): boolean {
  if (git(['cat-file', '-e', `${sha}^{commit}`], cwd) !== undefined) return true;
  git(['fetch', '--quiet', '--depth=1', 'origin', sha], cwd);
  return git(['cat-file', '-e', `${sha}^{commit}`], cwd) !== undefined;
}

async function run(): Promise<void> {
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const projectDir = resolve(workspace, getInput('working-directory', '.'));
  const projectRel = relative(workspace, projectDir).split('\\').join('/');
  const name = getInput('name', 'traceloop');
  const requirementsPath = getInput('requirements', 'requirements.md');
  const event = readEvent();
  const head = event.headSha ?? event.sha ?? 'HEAD';

  const junitFiles = expandGlobs(getInput('junit', 'junit.xml'), projectDir);
  if (junitFiles.length === 0) throw new Error(`no JUnit file matches "${getInput('junit', 'junit.xml')}" in ${projectRel || '.'}`);

  // What this PR changed, relative to the project folder.
  let changes: Changes = { files: {} };
  let baseRequirements: { path: string; text: string } | undefined;
  if (event.baseSha && ensureCommit(event.baseSha, workspace)) {
    const range = event.pr !== undefined ? `${event.baseSha}...${head}` : `${event.baseSha}..${head}`;
    const diff = git(['diff', '--unified=0', '--no-color', range], workspace);
    if (diff !== undefined) changes = rebaseChanges(parseUnifiedDiff(diff), projectRel);
    const repoReqPath = [projectRel, requirementsPath].filter(Boolean).join('/').replace(/^\.\//, '');
    const baseText = git(['show', `${event.baseSha}:${repoReqPath}`], workspace);
    if (baseText !== undefined) baseRequirements = { path: requirementsPath, text: baseText };
  } else if (event.baseSha) {
    warning('TraceLoop could not read the base commit; use actions/checkout with fetch-depth: 0 so it can see what this PR changed.');
  }

  const dataBranch = getInput('data-branch', 'traceloop-data');
  let previous: Report | undefined;
  const latest = readDataFile(workspace, dataBranch, `${name}/latest.json`);
  if (latest) {
    try {
      previous = JSON.parse(latest) as Report;
    } catch {
      warning(`${dataBranch}:${name}/latest.json is not valid JSON; ignoring it`);
    }
  }
  if (!baseRequirements && previous) {
    // No base commit to read: rebuild the old wording from the last saved report.
    baseRequirements = { path: requirementsPath, text: previous.criteria.map((c) => `- ${c.id} ${c.text}`).join('\n') };
  }

  const mutationPath = getInput('mutation');
  let mutation: { path: string; text: string } | undefined;
  if (mutationPath) {
    try {
      mutation = { path: mutationPath, text: readFileSync(join(projectDir, mutationPath), 'utf8') };
    } catch {
      info(`No mutation report at ${mutationPath}: TraceLoop will say "no mutation evidence".`);
    }
  }

  const reader = diskReader(projectDir);
  const blockOnWeak = getBoolean('block-on-weak', false);
  const report = runCheck({
    requirements: { path: requirementsPath, text: readFileSync(join(projectDir, requirementsPath), 'utf8') },
    junit: junitFiles.map((path) => ({ path, text: readFileSync(join(projectDir, path), 'utf8') })),
    readFile: reader,
    root: projectDir,
    ...(mutation ? { mutation } : {}),
    ...(baseRequirements ? { baseRequirements } : {}),
    changes,
    blockOnWeak,
    run: {
      ...(event.repo ? { repo: event.repo } : {}),
      sha: head,
      ...(event.ref ? { ref: event.ref } : {}),
      ...(event.branch ? { branch: event.branch } : {}),
      ...(event.pr !== undefined ? { pr: event.pr } : {}),
      event: event.name,
      ...(event.baseSha ? { baseSha: event.baseSha } : {}),
    },
  });

  // AI explainer (advice only). Skipped quietly without a key (REQ-3.7).
  const apiKey = getInput('llm-api-key');
  const aiCache: AiCache = {};
  if (apiKey) {
    const cached = readDataFile(workspace, dataBranch, `${name}/ai-cache.json`);
    if (cached) {
      try {
        Object.assign(aiCache, JSON.parse(cached) as AiCache);
      } catch {
        info('ai-cache.json is not valid JSON; starting a new cache');
      }
    }
  }
  const before = new Set(Object.keys(aiCache));
  const provider = (getInput('llm-provider', 'gemini') === 'anthropic' ? 'anthropic' : 'gemini') as LlmProvider;
  const llm = apiKey ? makeAsk(provider, apiKey, getInput('llm-model') || undefined) : undefined;
  await explainReport(report, {
    ...(llm ? { ask: llm.ask, model: llm.model, minIntervalMs: llm.minIntervalMs, log: info } : {}),
    readFile: reader,
    cache: aiCache,
    blockOnWeak,
  });
  const newAnswers = Object.fromEntries(Object.entries(aiCache).filter(([k]) => !before.has(k)));

  info(renderTable(report));
  const dashboardUrl = getInput('dashboard-url');
  const markdown = renderMarkdown(report, {
    marker: markerFor(name),
    title: getInput('title', name === 'traceloop' ? 'TraceLoop' : `TraceLoop · ${name}`),
    ...(dashboardUrl ? { dashboardUrl } : {}),
  });
  appendSummary(markdown);
  writeFileSync(join(projectDir, 'traceloop-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(projectDir, 'traceloop-comment.md'), `${markdown}\n`);

  const token = getInput('github-token');
  if (event.pr !== undefined && getBoolean('comment', true) && token && event.repo) {
    if (event.fork) {
      info('This PR comes from a fork, so the token is read-only: the report is in the job summary instead of a comment.');
    } else {
      try {
        const result = await upsertComment(new GitHubApi(token, event.repo), event.pr, markerFor(name), markdown);
        info(`PR comment ${result.action} (id ${result.id})`);
      } catch (err) {
        warning(`Could not post the PR comment: ${(err as Error).message}. Grant "pull-requests: write" in the workflow.`);
      }
    }
  }

  if (getBoolean('save-report', true) && !event.fork && event.name !== 'local') {
    try {
      const onDefault = event.pr === undefined && event.branch !== undefined && event.branch === (event.defaultBranch ?? 'main');
      const benchPath = getInput('bench');
      let bench: unknown;
      if (benchPath) {
        try {
          bench = JSON.parse(readFileSync(resolve(workspace, benchPath), 'utf8'));
        } catch {
          info(`No benchmark at ${benchPath}`);
        }
      }
      saveReport({ cwd: workspace, dataBranch, name, report, onDefaultBranch: onDefault, ...(bench !== undefined ? { bench } : {}), aiCache: newAnswers, log: info });
    } catch (err) {
      warning(`Could not save the report to ${dataBranch}: ${(err as Error).message}. Grant "contents: write" in the workflow.`);
    }
  }

  setOutput('kept', report.summary.kept);
  setOutput('total', report.summary.total);
  setOutput('passed', report.gate.passed);
  setOutput('report', join(projectDir, 'traceloop-report.json'));

  if (!report.gate.passed) {
    const reasons = report.gate.blocking.map((b) => `${b.id}: ${b.reason}`).join('; ');
    process.stdout.write(`::error title=TraceLoop check failed::${reasons}\n`);
    process.exitCode = 1;
  }
}

run().catch((err: Error) => {
  process.stdout.write(`::error title=TraceLoop could not run::${(err.stack ?? err.message).replace(/\n/g, '%0A')}\n`);
  process.exitCode = 1;
});
