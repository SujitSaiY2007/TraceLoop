import { describe, expect, test } from 'vitest';
import { buildPrompt, checkCitations, explainReport, parseAnswer, runCheck, type AiAnswer, type AiCache, type AskFn } from '../src/index.js';

const REQS = [
  '# Requirements',
  '## REQ-1 Login',
  '- REQ-1.1 WHEN a user fails to sign in 5 times, THE SYSTEM SHALL lock the account for 15 minutes.',
  '- REQ-1.2 WHEN a password is shorter than 8 characters, THE SYSTEM SHALL reject it.',
].join('\n');

const TEST_FILE = [
  "import { expect, test } from 'vitest';", //                          1
  "import { lock, validLength } from '../src/login';", //               2
  '', //                                                                3
  "test('REQ-1.1 locks after 5 failures', () => {", //                  4
  '  const acct = lock(5);', //                                         5
  '  expect(acct.locked).toBe(true);', //                               6
  '});', //                                                             7
  '', //                                                                8
  "test('REQ-1.2 rejects short passwords', () => {", //                 9
  "  const n = 'abcdefg'.length;", //                                   10
  '  expect(validLength(12)).toBe(true);', //                           11
  '});', //                                                             12
].join('\n');

const JUNIT = `<?xml version="1.0"?>
<testsuites><testsuite name="test/login.test.ts" tests="2">
<testcase classname="test/login.test.ts" name="REQ-1.1 locks after 5 failures" file="test/login.test.ts"/>
<testcase classname="test/login.test.ts" name="REQ-1.2 rejects short passwords" file="test/login.test.ts"/>
</testsuite></testsuites>`;

const files: Record<string, string> = { 'test/login.test.ts': TEST_FILE };
const readFile = (p: string) => files[p];

function baseReport() {
  return runCheck({ requirements: { path: 'requirements.md', text: REQS }, junit: [{ path: 'junit.xml', text: JUNIT }], readFile, now: new Date('2026-12-10T00:00:00Z') });
}

const ANSWERS: Record<string, AiAnswer> = {
  'REQ-1.1': {
    summary: 'The lock is checked but not its 15 minute length.',
    clauses: [
      { clause: 'after 5 failed sign-ins', checked: 'yes', citations: [{ file: 'test/login.test.ts', line: 6 }], note: '' },
      { clause: 'locked for 15 minutes', checked: 'no', citations: [], note: 'no assertion on the lock period' },
    ],
  },
  'REQ-1.2': {
    summary: 'Only a long password is tried.',
    clauses: [{ clause: 'shorter than 8 characters is rejected', checked: 'partly', citations: [{ file: 'test/login.test.ts', line: 11 }], note: 'only the accepted side is checked' }],
  },
};

function fakeAsk(calls: string[], answers = ANSWERS): AskFn {
  return async (prompt) => {
    const id = /Promise (REQ-[\d.]+)/.exec(prompt)![1]!;
    calls.push(id);
    return { answer: answers[id]! };
  };
}

describe('AI explainer', () => {
  test('REQ-3.5 gives an answer per clause with a cited test line or "not checked"', async () => {
    const report = await explainReport(baseReport(), { ask: fakeAsk([]), readFile });
    const c = report.criteria.find((x) => x.id === 'REQ-1.1')!;
    const ai = c.evidence.find((e) => e.kind === 'ai')!;
    expect(ai.severity).toBe('problem');
    expect(ai.deterministic).toBe(false);
    expect(ai.message).toContain('"locked for 15 minutes" is not checked');
    const clauses = (ai.data as { clauses: AiAnswer['clauses'] }).clauses;
    expect(clauses).toHaveLength(2);
    expect(c.status).toBe('weak');
    expect(report.ai).toMatchObject({ enabled: true, answers: 2, citations: 2, citationsOk: 2 });
  });

  test('REQ-3.5 the prompt numbers test lines so citations can be checked', () => {
    const c = baseReport().criteria.find((x) => x.id === 'REQ-1.1')!;
    const prompt = buildPrompt(c, readFile)!;
    expect(prompt).toContain('Promise REQ-1.1');
    expect(prompt).toContain('   6 |   expect(acct.locked).toBe(true);');
    expect(prompt).not.toContain('REQ-1.2 rejects');
  });

  test('REQ-3.6 a citation of a line with no assertion marks the answer unverified', async () => {
    const bad: AiAnswer = { summary: '', clauses: [{ clause: 'shorter than 8 is rejected', checked: 'yes', citations: [{ file: 'test/login.test.ts', line: 10 }], note: '' }] };
    const report = await explainReport(baseReport(), { ask: fakeAsk([], { ...ANSWERS, 'REQ-1.2': bad }), readFile });
    const c = report.criteria.find((x) => x.id === 'REQ-1.2')!;
    const ai = c.evidence.find((e) => e.kind === 'ai')!;
    expect(ai.severity).toBe('info');
    expect(ai.message).toContain('citations did not check out');
    expect(c.status).toBe('verified');
  });

  test('REQ-3.6 a citation outside every linked test, or a missing citation, fails the check', () => {
    const c = baseReport().criteria.find((x) => x.id === 'REQ-1.1')!;
    const outside = checkCitations({ summary: '', clauses: [{ clause: 'x', checked: 'yes', citations: [{ file: 'test/login.test.ts', line: 11 }], note: '' }] }, c);
    expect(outside.ok).toBe(false);
    expect(outside.problems[0]).toContain('not inside a linked test');
    const missing = checkCitations({ summary: '', clauses: [{ clause: 'x', checked: 'yes', citations: [], note: '' }] }, c);
    expect(missing.ok).toBe(false);
  });

  test('REQ-3.6 AI Weak never blocks the merge, even with block-on-weak', async () => {
    const r = baseReport();
    for (const c of r.criteria) {
      c.touched = true;
      c.touchReasons = ['test changed in this PR'];
    }
    const report = await explainReport(r, { ask: fakeAsk([]), readFile, blockOnWeak: true });
    expect(report.criteria.filter((c) => c.status === 'weak')).toHaveLength(2);
    expect(report.gate.passed).toBe(true);
  });

  test('REQ-3.7 with no key the AI step is skipped quietly', async () => {
    const report = await explainReport(baseReport(), { readFile });
    expect(report.ai.enabled).toBe(false);
    expect(report.ai.reason).toContain('no API key');
    expect(report.warnings).toEqual([]);
    expect(report.criteria.every((c) => c.status === 'verified')).toBe(true);
  });

  test('REQ-3.7 cached answers are reused for an unchanged promise and test', async () => {
    const cache: AiCache = {};
    const first: string[] = [];
    await explainReport(baseReport(), { ask: fakeAsk(first), readFile, cache });
    expect(first).toHaveLength(2);
    const second: string[] = [];
    const report = await explainReport(baseReport(), { ask: fakeAsk(second), readFile, cache });
    expect(second).toHaveLength(0);
    expect(report.ai.fromCache).toBe(2);
    files['test/login.test.ts'] = TEST_FILE.replace('lock(5)', 'lock(5) ');
    const third: string[] = [];
    await explainReport(baseReport(), { ask: fakeAsk(third), readFile, cache });
    expect(third).toEqual(['REQ-1.1']);
    files['test/login.test.ts'] = TEST_FILE;
  });

  test('REQ-3.7 a failed or refused call leaves the deterministic status alone', async () => {
    const report = await explainReport(baseReport(), { ask: async () => ({ error: 'network down' }), readFile });
    expect(report.criteria.every((c) => c.status === 'verified')).toBe(true);
    expect(report.ai.reason).toContain('network down');
    const refused = await explainReport(baseReport(), { ask: async () => ({ refused: 'declined' }), readFile });
    expect(refused.criteria.every((c) => c.status === 'verified')).toBe(true);
  });

  test('REQ-3.5 parseAnswer rejects answers without clauses', () => {
    expect(() => parseAnswer('{"summary":"x"}')).toThrow();
    expect(parseAnswer('{"summary":"s","clauses":[{"clause":"a","checked":"no","citations":[],"note":""}]}').clauses).toHaveLength(1);
  });
});

describe('AI explainer request', () => {
  test('REQ-3.5 with llm-provider anthropic, sends one structured-output request to Claude and reads the JSON answer', async () => {
    const { createServer } = await import('node:http');
    let seen: { body: Record<string, unknown>; beta?: string; key?: string } | undefined;
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        seen = { body: JSON.parse(raw), beta: req.headers['anthropic-beta'] as string, key: (req.headers['x-api-key'] as string) ?? String(req.headers.authorization).replace(/^Bearer /, '') };
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({
          id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 10 },
          content: [{ type: 'text', text: JSON.stringify(ANSWERS['REQ-1.1']) }],
        }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const { anthropicAsk } = await import('../src/index.js');
      const result = await anthropicAsk('test-key', undefined, `http://127.0.0.1:${port}`)('Promise REQ-1.1: x');
      expect(result).toEqual({ answer: ANSWERS['REQ-1.1'] });
      expect(seen!.key).toBe('test-key');
      expect(seen!.beta).toContain('server-side-fallback-2026-07-01');
      expect(seen!.body).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { format: { type: 'json_schema' } } });
      expect(seen!.body).not.toHaveProperty('thinking');
    } finally {
      server.close();
    }
  });

  test('REQ-3.5 sends a JSON-schema request to the free Gemini API, retries once after a 429', async () => {
    const { createServer } = await import('node:http');
    const seen: { url?: string; key?: string; body: Record<string, any> }[] = [];
    let first = true;
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        seen.push({ url: req.url, key: req.headers['x-goog-api-key'] as string, body: JSON.parse(raw) });
        res.setHeader('content-type', 'application/json');
        if (first) {
          first = false;
          res.statusCode = 429;
          res.end(JSON.stringify({ error: { message: 'quota' } }));
          return;
        }
        res.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(ANSWERS['REQ-1.2']) }] } }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const { geminiAsk } = await import('../src/index.js');
      const waits: number[] = [];
      const ask = geminiAsk('free-key', 'gemini-test', `http://127.0.0.1:${port}`, async (ms) => { waits.push(ms); });
      expect(await ask('Promise REQ-1.2: x')).toEqual({ answer: ANSWERS['REQ-1.2'] });
      expect(seen).toHaveLength(2);
      expect(waits).toEqual([30_000]);
      expect(seen[1]!.url).toBe('/v1beta/models/gemini-test:generateContent');
      expect(seen[1]!.key).toBe('free-key');
      expect(seen[1]!.body.generationConfig).toMatchObject({ responseMimeType: 'application/json', temperature: 0, thinkingConfig: { thinkingLevel: 'low' } });
      expect(seen[1]!.body.generationConfig.responseJsonSchema.required).toContain('clauses');
      expect(seen[1]!.body.contents[0].parts[0].text).toBe('Promise REQ-1.2: x');
    } finally {
      server.close();
    }
  });

  test('REQ-3.5 Gemini safety blocks are a refusal, not an error', async () => {
    const { createServer } = await import('node:http');
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const { geminiAsk } = await import('../src/index.js');
      expect(await geminiAsk('k', undefined, `http://127.0.0.1:${port}`)('Promise REQ-1.1: x')).toEqual({ refused: 'declined (SAFETY)' });
    } finally {
      server.close();
    }
  });

  test('REQ-3.5 free-tier pacing waits between new calls but not before the first or for cached ones', async () => {
    const waits: number[] = [];
    const calls: string[] = [];
    await explainReport(baseReport(), { ask: fakeAsk(calls), readFile, minIntervalMs: 7000, sleep: async (ms) => { waits.push(ms); } });
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([7000]);
    const { makeAsk } = await import('../src/index.js');
    expect(makeAsk('gemini', 'k')).toMatchObject({ model: 'gemini-3.5-flash-lite', minIntervalMs: 7000 });
    expect(makeAsk('anthropic', 'k')).toMatchObject({ model: 'claude-opus-5-5', minIntervalMs: 0 });
  });

  test('REQ-3.7 the AI step stops early on a time budget or repeated rate limits, and logs each call', async () => {
    let now = 0;
    const lines: string[] = [];
    const slow: AskFn = async (prompt) => { now += 300_000; return fakeAsk([])(prompt); };
    const timed = await explainReport(baseReport(), { ask: slow, readFile, clock: () => now, log: (l) => lines.push(l) });
    expect(timed.ai.answers).toBe(1);
    expect(timed.warnings.join(' ')).toContain('stopped after 240 s');
    expect(lines[0]).toMatch(/^AI REQ-1\.1: answered in 300\.0 s$/);

    const calls: string[] = [];
    const limited: AskFn = async (prompt) => { calls.push(prompt); return { error: 'rate limit (429) after a retry' }; };
    const r = await explainReport(baseReport(), { ask: limited, readFile });
    expect(calls).toHaveLength(2);
    expect(r.warnings.join(' ')).toContain('rate-limited');
    expect(r.criteria.every((c) => c.status === 'verified')).toBe(true);
  });

  test('REQ-3.5 Gemini "high demand" (503) is retried once after 15 s', async () => {
    const { createServer } = await import('node:http');
    let n = 0;
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      if (n++ === 0) {
        res.statusCode = 503;
        res.end(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }));
        return;
      }
      res.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(ANSWERS['REQ-1.1']) }] } }] }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const { geminiAsk } = await import('../src/index.js');
      const waits: number[] = [];
      expect(await geminiAsk('k', undefined, `http://127.0.0.1:${port}`, async (ms) => { waits.push(ms); })('Promise REQ-1.1: x')).toEqual({ answer: ANSWERS['REQ-1.1'] });
      expect(waits).toEqual([15_000]);
    } finally {
      server.close();
    }
  });

  test('REQ-3.5 a daily Gemini quota is reported at once, without the 30 s retry', async () => {
    const { createServer } = await import('node:http');
    let n = 0;
    const server = createServer((_req, res) => {
      n++;
      res.statusCode = 429;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: { message: 'Generate content requests per day limit exceeded on Free Tier.' } }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const { geminiAsk } = await import('../src/index.js');
      const waits: number[] = [];
      const result = await geminiAsk('k', undefined, `http://127.0.0.1:${port}`, async (ms) => { waits.push(ms); })('Promise REQ-1.1: x');
      expect(result).toMatchObject({ error: expect.stringContaining('per day') });
      expect(waits).toEqual([]);
      expect(n).toBe(1);
    } finally {
      server.close();
    }
  });
});
