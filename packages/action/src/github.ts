// The few GitHub Actions and REST pieces TraceLoop needs, with no dependencies.

import { appendFileSync, readFileSync } from 'node:fs';

export function getInput(name: string, fallback = ''): string {
  const value = process.env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

export function getBoolean(name: string, fallback: boolean): boolean {
  const value = getInput(name, String(fallback)).toLowerCase();
  return value === 'true' || value === 'yes' || value === '1';
}

export function setOutput(name: string, value: string | number | boolean) {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `${name}=${String(value)}\n`);
}

export function appendSummary(markdown: string) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `${markdown}\n`);
}

export function info(line: string) {
  process.stdout.write(`${line}\n`);
}

export function warning(line: string) {
  process.stdout.write(`::warning::${line.replace(/\n/g, '%0A')}\n`);
}

export function group<T>(title: string, fn: () => T): T {
  process.stdout.write(`::group::${title}\n`);
  try {
    return fn();
  } finally {
    process.stdout.write('::endgroup::\n');
  }
}

export interface EventInfo {
  name: string;
  repo?: string;
  sha?: string;
  ref?: string;
  branch?: string;
  defaultBranch?: string;
  pr?: number;
  baseSha?: string;
  headSha?: string;
  /** True for a PR from a fork, where the token is read-only. */
  fork: boolean;
}

export function readEvent(): EventInfo {
  const name = process.env.GITHUB_EVENT_NAME ?? 'local';
  let payload: Record<string, any> = {};
  try {
    if (process.env.GITHUB_EVENT_PATH) payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    payload = {};
  }
  const ev: EventInfo = { name, fork: false };
  if (process.env.GITHUB_REPOSITORY) ev.repo = process.env.GITHUB_REPOSITORY;
  if (process.env.GITHUB_SHA) ev.sha = process.env.GITHUB_SHA;
  if (process.env.GITHUB_REF) ev.ref = process.env.GITHUB_REF;
  const branch = process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME;
  if (branch) ev.branch = branch;
  const defaultBranch = payload.repository?.default_branch;
  if (typeof defaultBranch === 'string') ev.defaultBranch = defaultBranch;
  const pr = payload.pull_request;
  if (pr) {
    ev.pr = Number(pr.number);
    ev.baseSha = pr.base?.sha;
    ev.headSha = pr.head?.sha;
    ev.fork = Boolean(pr.head?.repo && pr.base?.repo && pr.head.repo.full_name !== pr.base.repo.full_name);
  } else if (name === 'push' && typeof payload.before === 'string' && !/^0+$/.test(payload.before)) {
    ev.baseSha = payload.before;
    ev.headSha = payload.after;
  }
  return ev;
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class GitHubApi {
  constructor(
    private token: string,
    private repo: string,
    private fetchImpl: Fetch = fetch,
    private base = process.env.GITHUB_API_URL ?? 'https://api.github.com',
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
        'user-agent': 'traceloop-action',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      throw new Error(`GitHub API ${method} ${path} failed: ${res.status} ${await res.text()}`);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  repoPath(rest: string): string {
    return `/repos/${this.repo}${rest}`;
  }
}
