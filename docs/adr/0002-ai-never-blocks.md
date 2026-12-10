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
