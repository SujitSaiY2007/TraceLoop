# ADR 0004: Read Stryker's mutation report instead of mutating code ourselves

Date: 10 Dec 2026. Status: accepted.

## Context
A surviving mutant is hard evidence that no test checks a line. Writing a mutation
engine is out of scope, and mutating a whole repo on every PR is slow.

## Decision
TraceLoop reads StrykerJS's standard JSON report (mutation-testing-report-schema),
which lists for every mutant the tests that ran it (`coveredBy`) and the tests that
caught it (`killedBy`). Stryker runs in incremental mode, so only changed code and
tests are re-tested, and with `disableBail` so `killedBy` lists every killing test.
JavaScript and TypeScript only in v1. Without a report TraceLoop says
"no mutation evidence" instead of guessing.

## Consequences
- Mutation evidence is per criterion, which Stryker, PIT and mutmut do not give
  (they score per file or per project).
- Other languages can plug in later through the same schema.
