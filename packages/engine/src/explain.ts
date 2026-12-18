// AI test-adequacy explainer (REQ-3.5, REQ-3.6, REQ-3.7).
//
// For each promise the deterministic checks call Verified, the model reads the
// promise and its linked test bodies (with line numbers) and answers clause by
// clause: is this part of the promise checked, and on which line? TraceLoop then
// checks every citation itself: the line must be inside a linked test and hold a
// real assertion. Only an answer whose citations all check out may mark a promise
// Weak, and AI Weak never blocks a merge (ADR 0002). With no API key the step is
// skipped quietly.

import { createHash } from 'node:crypto';
import type { FileReader } from './files.js';
import { decideGate } from './gate.js';
import { buildGraph } from './graph.js';
import { canonicalPath } from './paths.js';
import { decideStatus } from './status.js';
import type { CriterionResult, Evidence, Report } from './types.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';
/** Free tier in Google AI Studio (no card needed). Override with llm-model. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export type LlmProvider = 'gemini' | 'anthropic';

export interface ClauseAnswer {
  /** A short part of the promise, in its own words. */
  clause: string;
  /** yes: an assertion checks it. partly: something near it is checked. no: nothing checks it. */
  checked: 'yes' | 'partly' | 'no';
  /** file:line (or file:line-endLine for a multi-line assertion) of the assertions that check it. Required for yes and partly. */
  citations: { file: string; line: number; endLine?: number }[];
  note: string;
}

export interface AiAnswer {
  clauses: ClauseAnswer[];
  summary: string;
}

export type AskResult = { answer: AiAnswer } | { refused: string } | { error: string };

/** Sends one prompt to a model. The default uses the Anthropic SDK; tests pass a fake. */
export type AskFn = (prompt: string) => Promise<AskResult>;

export interface AiCacheEntry {
  answer: AiAnswer;
  model: string;
  at: string;
}

export type AiCache = Record<string, AiCacheEntry>;

export interface ExplainOptions {
  ask?: AskFn;
  model?: string;
  readFile: FileReader;
  cache?: AiCache;
  /** Most promises to send to the model in one run (default 20). Cached answers do not count. */
  limit?: number;
  /** Only explain promises this PR touched, when the report has a PR (default true). */
  touchedOnly?: boolean;
  blockOnWeak?: boolean;
  now?: Date;
  /** Wait at least this long between new model calls, to stay inside free-tier rate limits. */
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Stop starting new calls after this long (default 4 minutes), so the AI step can never hold up CI. */
  budgetMs?: number;
  /** Clock for the budget (tests). */
  clock?: () => number;
  log?: (line: string) => void;
}

export interface CitationCheck {
  ok: boolean;
  checked: number;
  passed: number;
  problems: string[];
}

const SYSTEM = [
  'You review whether automated tests really check a written promise (an acceptance criterion).',
  'Split the promise into its clauses: each condition, number, limit, outcome and negation that a reader would expect a test to prove.',
  'For every clause, say whether an assertion in the given test code checks it: "yes" if an assertion directly checks that exact behaviour,',
  '"partly" if something related is checked but not the clause itself (for example a different function, a weaker comparison or only one side of a limit),',
  '"no" if nothing checks it. For "yes" and "partly", cite the exact file and line number of each assertion, using the line numbers shown.',
  'Never cite a line that is not shown. Be strict: a test that calls a different function than the promise is about does not check the promise.',
].join(' ');

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['clauses', 'summary'],
  properties: {
    summary: { type: 'string', description: 'One sentence: does the test prove the promise?' },
    clauses: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['clause', 'checked', 'citations', 'note'],
        properties: {
          clause: { type: 'string' },
          checked: { type: 'string', enum: ['yes', 'partly', 'no'] },
          citations: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['file', 'line'],
              properties: { file: { type: 'string' }, line: { type: 'integer' }, endLine: { type: 'integer', description: 'Last line, only for an assertion that runs over several lines.' } },
            },
          },
          note: { type: 'string' },
        },
      },
    },
  },
} as const;

/** The default AskFn: Claude through the official SDK, structured JSON output, server-side refusal fallback. */
export function anthropicAsk(apiKey: string, model = DEFAULT_MODEL, baseURL?: string): AskFn {
  return async (prompt) => {
    try {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}), maxRetries: 2 });
      const response = await client.beta.messages.create({
        model,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA as unknown as Record<string, unknown> } },
      });
      if (response.stop_reason === 'refusal') return { refused: 'the model declined to answer' };
      if (response.stop_reason === 'max_tokens') return { error: 'the answer was cut off (max_tokens)' };
      const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      return { answer: parseAnswer(text) };
    } catch (err) {
      return { error: (err as Error).message };
    }
  };
}

/**
 * Gemini through its REST API (free tier in Google AI Studio). JSON schema
 * output via generationConfig. One retry after a 429 (rate limit).
 */
export function geminiAsk(apiKey: string, model = DEFAULT_GEMINI_MODEL, baseURL = 'https://generativelanguage.googleapis.com', sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), timeoutMs = 90_000): AskFn {
  return async (prompt) => {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: SCHEMA, temperature: 0, maxOutputTokens: 8000, thinkingConfig: { thinkingLevel: 'low' } },
    });
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(`${baseURL}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        // 429 = rate limit, 500/503 = model overloaded ("high demand"): wait and try once more.
        const data = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
          promptFeedback?: { blockReason?: string };
          candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
        };
        // A daily quota will not come back in 30 s, so only per-minute limits are retried.
        const daily = /per day|PerDay/i.test(data.error?.message ?? '');
        if ((res.status === 429 || res.status === 500 || res.status === 503) && attempt === 1 && !daily) {
          await sleep(res.status === 429 ? 30_000 : 15_000);
          continue;
        }
        if (!res.ok) return { error: `Gemini ${res.status}: ${data.error?.message ?? 'request failed'}` };
        if (data.promptFeedback?.blockReason) return { refused: `blocked (${data.promptFeedback.blockReason})` };
        const cand = data.candidates?.[0];
        if (!cand) return { error: 'Gemini returned no answer' };
        if (cand.finishReason === 'SAFETY' || cand.finishReason === 'RECITATION') return { refused: `declined (${cand.finishReason})` };
        if (cand.finishReason === 'MAX_TOKENS') return { error: 'the answer was cut off (max tokens)' };
        const text = (cand.content?.parts ?? []).map((p) => p.text ?? '').join('');
        return { answer: parseAnswer(text) };
      } catch (err) {
        const e = err as Error;
        return { error: e.name === 'TimeoutError' ? `Gemini did not answer within ${timeoutMs / 1000} s` : e.message };
      }
    }
    return { error: 'rate limit (429) after a retry' };
  };
}

/** Picks the provider. Gemini is the default because its tier is free. */
export function makeAsk(provider: LlmProvider, apiKey: string, model?: string, baseURL?: string): { ask: AskFn; model: string; minIntervalMs: number } {
  if (provider === 'anthropic') {
    const m = model || DEFAULT_MODEL;
    return { ask: anthropicAsk(apiKey, m, baseURL), model: m, minIntervalMs: 0 };
  }
  const m = model || DEFAULT_GEMINI_MODEL;
  // Free-tier limits are about 10 requests a minute; one call every 7 s stays under them.
  return { ask: geminiAsk(apiKey, m, baseURL), model: m, minIntervalMs: 7000 };
}

/** Parse and shape-check the model's JSON. Throws on anything unexpected. */
export function parseAnswer(text: string): AiAnswer {
  const raw = JSON.parse(text) as Partial<AiAnswer>;
  if (!raw || !Array.isArray(raw.clauses)) throw new Error('answer has no clauses');
  const clauses: ClauseAnswer[] = raw.clauses.map((c) => {
    if (typeof c?.clause !== 'string' || !['yes', 'partly', 'no'].includes(c.checked as string)) throw new Error('bad clause');
    const citations = Array.isArray(c.citations)
      ? c.citations
          .filter((x) => typeof x?.file === 'string' && Number.isInteger(x?.line))
          .map((x) => ({ file: x.file, line: x.line, ...(Number.isInteger(x.endLine) && x.endLine !== x.line ? { endLine: x.endLine } : {}) }))
      : [];
    return { clause: c.clause, checked: c.checked, citations, note: typeof c.note === 'string' ? c.note : '' };
  });
  return { clauses, summary: typeof raw.summary === 'string' ? raw.summary : '' };
}

function numbered(file: string, lines: string[], start: number, end: number): string {
  const out: string[] = [];
  for (let n = start; n <= end && n <= lines.length; n++) out.push(`${String(n).padStart(4)} | ${lines[n - 1]}`);
  return `File: ${file}\n${out.join('\n')}`;
}

/** The prompt for one promise, or undefined when no test body can be shown. */
export function buildPrompt(c: CriterionResult, readFile: FileReader): string | undefined {
  const blocks: string[] = [];
  for (const t of c.tests) {
    if (!t.file || !t.startLine || !t.endLine) continue;
    const text = readFile(t.file);
    if (text === undefined) continue;
    blocks.push(`Test "${t.name}" (${t.outcome}):\n${numbered(t.file, text.split(/\r?\n/), t.startLine, t.endLine)}`);
  }
  if (blocks.length === 0) return undefined;
  const code: string[] = [];
  for (const range of c.code.slice(0, 3)) {
    const text = readFile(range.file);
    if (text === undefined || range.lines.length === 0) continue;
    const lines = text.split(/\r?\n/);
    const start = Math.max(1, Math.min(...range.lines) - 2);
    const end = Math.min(lines.length, Math.max(...range.lines) + 2, start + 60);
    code.push(numbered(range.file, lines, start, end));
  }
  return [
    `Promise ${c.id}: ${c.text}`,
    '',
    'Linked tests:',
    blocks.join('\n\n'),
    ...(code.length > 0 ? ['', 'Code these tests run (for context only; do not cite it):', code.join('\n\n')] : []),
    '',
    'Answer clause by clause. Cite only assertion lines from the linked tests above.',
  ].join('\n');
}

export function cacheKey(model: string, prompt: string): string {
  return createHash('sha256').update(`${model}\n${SYSTEM}\n${prompt}`).digest('hex').slice(0, 32);
}

/** REQ-3.6: every citation must be a real assertion line inside a linked test. */
export function checkCitations(answer: AiAnswer, c: CriterionResult): CitationCheck {
  const problems: string[] = [];
  let checked = 0;
  let passed = 0;
  for (const clause of answer.clauses) {
    if (clause.checked !== 'no' && clause.citations.length === 0) problems.push(`"${clause.clause}" is marked ${clause.checked} with no citation`);
    for (const cite of clause.citations) {
      checked++;
      // Models write ./test/a.ts or test\\a.ts for test/a.ts.
      const file = canonicalPath(cite.file);
      const last = cite.endLine ?? cite.line;
      const where = last !== cite.line ? `${cite.file}:${cite.line}-${last}` : `${cite.file}:${cite.line}`;
      if (last < cite.line) {
        problems.push(`${where} is not a valid line range`);
        continue;
      }
      const test = c.tests.find((t) => t.file !== undefined && canonicalPath(t.file) === file && t.startLine !== undefined && t.endLine !== undefined && cite.line >= t.startLine && last <= t.endLine);
      if (!test) {
        problems.push(`${where} is not inside a linked test`);
        continue;
      }
      // Every cited line must belong to a real assertion: a range may not run past it into setup code.
      const lines = new Set(test.assertionLines ?? []);
      let ok = true;
      for (let n = cite.line; n <= last; n++) if (!lines.has(n)) ok = false;
      if (!ok) {
        problems.push(`${where} is not ${last !== cite.line ? 'all ' : ''}an assertion`);
        continue;
      }
      passed++;
    }
  }
  return { ok: problems.length === 0, checked, passed, problems };
}

/**
 * Adds AI evidence to a report produced by runCheck. Only Verified promises are
 * sent; statuses, counts and the gate are recomputed afterwards. Never throws:
 * any failure becomes a quiet note in report.ai.reason.
 */
export async function explainReport(report: Report, options: ExplainOptions): Promise<Report> {
  const model = options.model ?? DEFAULT_MODEL;
  if (!options.ask) {
    report.ai = { enabled: false, reason: 'no API key, so the AI explainer was skipped', answers: 0, fromCache: 0, citations: 0, citationsOk: 0 };
    return report;
  }
  const cache = options.cache ?? {};
  const limit = options.limit ?? 20;
  const touchedOnly = (options.touchedOnly ?? true) && report.run.pr !== undefined;
  const ai = { enabled: true, model, answers: 0, fromCache: 0, citations: 0, citationsOk: 0 } as Report['ai'];
  const errors: string[] = [];
  let sent = 0;
  const clock = options.clock ?? Date.now;
  const started = clock();
  const budgetMs = options.budgetMs ?? 240_000;
  const log = options.log ?? (() => {});
  let stopped: string | undefined;
  let rateLimited = 0;

  for (const c of report.criteria) {
    if (c.status !== 'verified') continue;
    if (touchedOnly && !c.touched) continue;
    const prompt = buildPrompt(c, options.readFile);
    if (!prompt) continue;
    const key = cacheKey(model, prompt);
    let answer: AiAnswer | undefined = cache[key]?.answer;
    if (answer) {
      ai.fromCache++;
    } else {
      if (sent >= limit || stopped) continue;
      if (clock() - started > budgetMs) {
        stopped = `AI explainer stopped after ${Math.round(budgetMs / 1000)} s; the rest wait for the next run`;
        continue;
      }
      if (sent > 0 && options.minIntervalMs) await (options.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(options.minIntervalMs);
      sent++;
      const t0 = clock();
      const result = await options.ask(prompt);
      log(`AI ${c.id}: ${'answer' in result ? 'answered' : 'refused' in result ? `no answer (${result.refused})` : `error (${result.error})`} in ${((clock() - t0) / 1000).toFixed(1)} s`);
      if ('error' in result && /429|503|rate limit|quota|high demand|overloaded/i.test(result.error)) {
        rateLimited++;
        if (rateLimited >= 2) stopped = 'AI explainer stopped: the model is rate-limited or overloaded; the rest wait for the next run';
      }
      if ('refused' in result) {
        c.evidence.push({ kind: 'ai', severity: 'info', deterministic: false, message: `AI gave no answer: ${result.refused}` });
        continue;
      }
      if ('error' in result) {
        errors.push(`${c.id}: ${result.error}`);
        continue;
      }
      answer = result.answer;
      cache[key] = { answer, model, at: (options.now ?? new Date()).toISOString() };
    }
    ai.answers++;
    const check = checkCitations(answer, c);
    ai.citations += check.checked;
    ai.citationsOk += check.passed;
    const gaps = answer.clauses.filter((x) => x.checked !== 'yes');
    const data = { clauses: answer.clauses, summary: answer.summary, citationsOk: check.ok, citationProblems: check.problems };
    let ev: Evidence;
    if (!check.ok) {
      ev = { kind: 'ai', severity: 'info', deterministic: false, message: `AI answer not used: its citations did not check out (${check.problems[0]})`, data };
    } else if (gaps.length > 0) {
      const first = gaps[0]!;
      ev = {
        kind: 'ai',
        severity: 'problem',
        deterministic: false,
        message: `"${first.clause}" is ${first.checked === 'no' ? 'not checked' : 'only partly checked'}${first.note ? `: ${first.note}` : ''}`,
        ...(first.citations[0] ? { at: `${first.citations[0].file}:${first.citations[0].line}` } : {}),
        data,
      };
    } else {
      ev = { kind: 'ai', severity: 'info', deterministic: false, message: `every clause is checked (${answer.clauses.length} clauses, citations verified)`, data };
    }
    c.evidence.push(ev);
    if (ev.severity === 'problem') {
      const { status, reasons } = decideStatus({
        linkedTests: c.tests.length,
        failedTests: c.tests.filter((t) => t.outcome === 'failed').length,
        evidence: c.evidence,
        reverify: false,
      });
      c.status = status;
      c.reasons = reasons;
    }
  }

  if (errors.length > 0) {
    ai.reason = `AI calls failed for ${errors.length} promise(s): ${errors[0]}`;
    report.warnings.push(ai.reason);
  }
  if (stopped) report.warnings.push(stopped);
  log(`AI explainer: ${ai.answers} answers (${ai.fromCache} cached), ${sent} calls, ${errors.length} errors${stopped ? `; ${stopped}` : ''}`);
  if (sent >= limit) report.warnings.push(`AI explainer stopped after ${limit} new answers; the rest wait for the next run`);
  report.ai = ai;

  // Recount and re-run the gate. AI Weak never blocks (weakOnlyFromAi in decideGate).
  for (const c of report.criteria) {
    c.blocking = false;
    delete c.blockReason;
  }
  report.gate = decideGate(report.criteria, options.blockOnWeak ?? report.gate.blockOnWeak);
  const byStatus = { verified: 0, weak: 0, failing: 0, untested: 0, reverify: 0 };
  for (const c of report.criteria) byStatus[c.status]++;
  report.summary = { ...report.summary, kept: byStatus.verified, byStatus };
  report.graph = buildGraph(report.requirements, report.criteria);
  return report;
}
