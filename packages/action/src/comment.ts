// Keeps exactly one TraceLoop comment per PR (per report name) and updates it in place.

import type { GitHubApi } from './github.js';

interface IssueComment {
  id: number;
  body?: string;
  user?: { type?: string; login?: string };
}

export function markerFor(name: string): string {
  return `<!-- traceloop:report:${name} -->`;
}

/** Finds our earlier comment by its hidden marker. Pages through every comment. */
export async function findComment(api: GitHubApi, pr: number, marker: string): Promise<IssueComment | undefined> {
  for (let page = 1; page < 50; page++) {
    const comments = await api.request<IssueComment[]>('GET', api.repoPath(`/issues/${pr}/comments?per_page=100&page=${page}`));
    const found = comments.find((c) => c.body?.includes(marker));
    if (found) return found;
    if (comments.length < 100) return undefined;
  }
  return undefined;
}

/** Creates the comment on the first run and edits it on every later run. */
export async function upsertComment(api: GitHubApi, pr: number, marker: string, body: string): Promise<{ id: number; action: 'created' | 'updated' }> {
  const text = body.includes(marker) ? body : `${marker}\n${body}`;
  const existing = await findComment(api, pr, marker);
  if (existing) {
    await api.request('PATCH', api.repoPath(`/issues/comments/${existing.id}`), { body: text });
    return { id: existing.id, action: 'updated' };
  }
  const created = await api.request<IssueComment>('POST', api.repoPath(`/issues/${pr}/comments`), { body: text });
  return { id: created.id, action: 'created' };
}
