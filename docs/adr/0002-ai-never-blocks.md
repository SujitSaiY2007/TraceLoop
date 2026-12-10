# ADR 0002: Deterministic checks decide; AI only explains

Date: 10 Dec 2026. Status: accepted.

## Context
An LLM can read a test and say "this never checks the message", which is useful,
but it can also invent line numbers or be confidently wrong. A merge gate must be
reproducible.

## Decision
Only deterministic checks can fail a PR: test results, assertion analysis,
mutation survivors and meaning drift. The AI step is optional. It answers clause by
clause and must cite a test line for every clause it calls checked. TraceLoop then
confirms that each cited line exists inside the test and holds an assertion; if not,
the answer is shown as unverified. AI never sets or clears a blocking status.

## Consequences
- The gate behaves the same with or without an API key.
- The benchmark reports every catch rate twice (with and without AI), so the value
  the AI adds is measured, not claimed.

## Update (PR 7): how it is built

- Model: `claude-opus-5-5` through the official `@anthropic-ai/sdk`, one request per promise, JSON schema output (`output_config.format`), effort `medium`. Server-side refusal fallback is on (`fallbacks: "default"`); a refusal or an error leaves the deterministic status alone.
- Only promises the deterministic checks call Verified are sent, and on a PR only the touched ones; at most 20 new answers per run.
- TraceLoop checks every citation: the line must be inside a linked test and be one of its real assertions. An answer with any bad citation is shown as "not used" and changes nothing.
- Answers are cached by a hash of model, instructions and prompt in `<name>/ai-cache.json` on the data branch, so an unchanged promise and test are never asked twice.
- Without `llm-api-key` the step is skipped quietly. The request shape is tested against a local fake server; a live run needs a key in the `GEMINI_API_KEY` secret.
- Provider (updated 10 Dec): the default is the Gemini API free tier (`gemini-3.5-flash-lite`, structured JSON output). The first live runs used `gemini-3.8-flash`, whose free tier allows only 20 requests a day and was often overloaded (503); Flash-Lite allows about 500 a day and 15 a minute, because the project must cost nothing. GitHub Models was considered (it would have used the built-in `GITHUB_TOKEN`) but GitHub retired it on 30 July 2026. Anthropic stays selectable with `llm-provider: anthropic`. Free-tier limits are handled by pacing calls 7 s apart, one retry after a 429, the 20-call cap, and the answer cache.
