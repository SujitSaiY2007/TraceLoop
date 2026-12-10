# ADR 0001: No server and no database in v1

Date: 10 Dec 2026. Status: accepted.

## Context
Free hosting tiers sleep or expire (Render, Supabase), and a hackathon demo cannot
depend on a cold start. TraceLoop also needs to run where the evidence is: inside
the project's own CI run, next to its test results.

## Decision
TraceLoop v1 is a GitHub Action plus a static site. Each run writes its report as
JSON to a `traceloop-data` branch in the same repository. That branch is the only
"database": the dashboard reads it, and the next run reads it to catch drift and
stale evidence. The dashboard is a static React site on GitHub Pages.

## Consequences
- Nothing to host, nothing to sleep, and the data is versioned by git.
- Two runs can race to push the data branch, so the workflow uses a concurrency
  group and the store retries a rejected push up to 3 times.
- A hosted multi-repo version (Cloudflare Worker + Neon) stays future work.
