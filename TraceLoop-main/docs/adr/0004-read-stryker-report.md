# ADR 0004: Read Stryker's mutation report instead of mutating code ourselves

Date: 10 Dec 2026. Status: accepted.

## Context
A surviving mutant is hard evidence that no test checks a line. Writing a mutation
engine is out of scope, and mutating a whole repo on every PR is slow.

## Decision
TraceLoop reads StrykerJS's standard JSON report (mutation-testing-report-schema),
which lists for every mutant the tests that ran it (`coveredBy`) and the tests that
caught it (`killedBy`). Stryker runs with `disableBail` so `killedBy` lists every killing test, and as a full
run: `--incremental` reuses old results, so a test added in the PR is missing from
`killedBy` (seen on demo PR 15, where 3 good promises turned Weak).
JavaScript and TypeScript only in v1. Without a report TraceLoop says
"no mutation evidence" instead of guessing.

## Consequences
- Mutation evidence is per criterion, which Stryker, PIT and mutmut do not give
  (they score per file or per project).
- Other languages can plug in later through the same schema.

## Update (PR 6): what we measured

- Trap repo: a full Stryker run with `coverageAnalysis: perTest` and `disableBail` takes about 10 s locally, so the trap workflow runs it on every PR (full run, not incremental).
- TraceLoop's own engine: the same settings ran for more than 10 minutes without finishing on a 4-core machine, so it stays out of PR CI. Run it by hand with `npm run mutation:self`. Until a nightly job exists, TraceLoop's self-check honestly reports "no mutation evidence" for its own promises.
- Attribution rule after the first run: range overlap gave 6 false Weak on good controls, so a surviving mutant now counts against a promise only if that promise's tests killed a non-crash mutant with the same range, or the mutant's original text holds a number or quoted literal from the promise. False Weak fell to 0 of 10.
- Two control fixes were made in the trap repo after the first mutation run showed them, and no label changed: an equivalent mutant in `isLocked` is now marked with a Stryker disable comment, and the REQ-3.3 control test gained one assertion on the archived note's title.
