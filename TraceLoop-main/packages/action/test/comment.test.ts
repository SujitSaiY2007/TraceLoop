import { describe, expect, test } from 'vitest';
import { markerFor, upsertComment } from '../src/comment.js';
import { GitHubApi, type Fetch } from '../src/github.js';

/** A tiny in-memory GitHub that stores issue comments. */
function fakeGitHub() {
  const comments: { id: number; body: string }[] = [];
  let next = 1;
  const calls: string[] = [];
  const fetchImpl: Fetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    const path = new URL(url).pathname + new URL(url).search;
    calls.push(`${method} ${path}`);
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    if (method === 'GET') {
      const page = Number(new URL(url).searchParams.get('page') ?? '1');
      const perPage = Number(new URL(url).searchParams.get('per_page') ?? '30');
      return json(comments.slice((page - 1) * perPage, page * perPage));
    }
    const body = JSON.parse(String(init?.body)) as { body: string };
    if (method === 'POST') {
      const c = { id: next++, body: body.body };
      comments.push(c);
      return json(c, 201);
    }
    if (method === 'PATCH') {
      const id = Number(path.split('/').pop());
      comments.find((c) => c.id === id)!.body = body.body;
      return json({ id });
    }
    return json({}, 404);
  };
  return { api: new GitHubApi('t', 'owner/repo', fetchImpl, 'https://api.test'), comments, calls };
}

describe('PR comment', () => {
  test('REQ-2.4 keeps exactly 1 TraceLoop comment and updates it on every push', async () => {
    const gh = fakeGitHub();
    gh.comments.push({ id: 900, body: 'LGTM from a human' });
    const marker = markerFor('traceloop');

    const first = await upsertComment(gh.api, 7, marker, `${marker}\n### TraceLoop: 3 of 26 promises kept`);
    const second = await upsertComment(gh.api, 7, marker, `${marker}\n### TraceLoop: 8 of 26 promises kept`);
    const third = await upsertComment(gh.api, 7, marker, '### TraceLoop: 11 of 26 promises kept');

    expect(first.action).toBe('created');
    expect([second, third]).toEqual([
      { id: first.id, action: 'updated' },
      { id: first.id, action: 'updated' },
    ]);
    const ours = gh.comments.filter((c) => c.body.includes(marker));
    expect(ours).toHaveLength(1);
    expect(ours[0]!.body).toBe(`${marker}\n### TraceLoop: 11 of 26 promises kept`);
    expect(gh.comments.find((c) => c.id === 900)!.body).toBe('LGTM from a human');
  });

  test('REQ-2.4 finds its comment on a later page and keeps reports with different names apart', async () => {
    const gh = fakeGitHub();
    for (let i = 0; i < 230; i++) gh.comments.push({ id: 100 + i, body: `note ${i}` });
    const own = markerFor('traceloop');
    const trap = markerFor('trap-repo');
    const a = await upsertComment(gh.api, 1, own, 'self report');
    const b = await upsertComment(gh.api, 1, trap, 'trap report');
    const again = await upsertComment(gh.api, 1, own, 'self report, second push');
    expect(a.id).not.toBe(b.id);
    expect(again).toEqual({ id: a.id, action: 'updated' });
    expect(gh.comments.filter((c) => c.body.startsWith('<!-- traceloop'))).toHaveLength(2);
    expect(gh.calls.filter((c) => c.startsWith('GET')).some((c) => c.includes('page=3'))).toBe(true);
  });
});
