# ADR 0003: Criterion IDs in test names are the reviewed link

Date: 10 Dec 2026. Status: accepted.

## Context
Linking tests to requirements by AI or by file names cannot be checked, so it
cannot be the source of truth.

## Decision
A test proves a criterion when the criterion's ID (REQ-4.1 or REQ_4_1) appears in
its test name or class name. The link is written by a person and reviewed in the
PR. Mutation coverage adds the code layer (which lines each test runs), and an
untagged test that runs the same lines as a criterion gets a link suggestion,
never an automatic link.

## Consequences
- Adopting TraceLoop means adding IDs to test names, a small, reviewable change.
- Suggestions help find missing links without ever changing a status by themselves.
