# Contributing to TraceLoop

Thanks for helping. TraceLoop is built with TraceLoop, so a contribution follows the same loop it asks of its users.

## The loop

1. **Start from a promise.** If your change adds or changes behaviour, add or edit a criterion in [requirements.md](requirements.md) with a new ID, in EARS form (`WHEN …, THE SYSTEM SHALL …`), with numbers written as digits.
2. **Name the promise in the test.** Every test name starts with the ID it proves: `test('REQ-3.1 flags a test with no assertions', …)`.
3. **Assert the promise, not just that something ran.** TraceLoop will mark a test Weak if it has no real assertion.
4. **Open a pull request.** CI runs the tests, the benchmark, and TraceLoop on itself. The PR comment tells you which promises your change touched.

## Setup

Node 22 or newer.

```bash
npm ci
npm run build        # engine, Action bundle and init CLI
npm test             # all unit tests (Vitest)
npm run typecheck
```

Dashboard: `npm run dev -w @traceloop/dashboard`. Its browser test: `npm run test:e2e -w @traceloop/dashboard` (needs `npx playwright install chromium`).

## House rules

- **Only deterministic checks may fail a PR.** AI output is advice and must never block or clear a status ([ADR 0002](docs/adr/0002-ai-never-blocks.md)).
- **Do not weaken a detector to make a number go up.** The trap repo's `labels.yml` and the targets in [docs/benchmarks.md](docs/benchmarks.md) were written before the detectors. A detector change must keep `traceloop bench` and the adversarial suite (`packages/engine/test/adversarial-*.test.ts`) passing, and a fix comes with a regression test.
- **Commit the bundles.** After changing `packages/action` or `packages/init`, run `npm run build` and commit `dist/`. CI fails if they are stale.
- **Keep claims honest.** Every number in the docs must come from a command in this repo.
- **Do not touch the demo branches** (`demo/*`). They change the trap repo on purpose.

## Reporting bugs and ideas

Use the issue templates. For a wrong status, include the criterion, the test, and the TraceLoop comment or report JSON.
