# TraceLoop benchmarks

These metrics and targets were fixed on Day 1 (10 Dec 2026), before any detector
was written. The trap repo's right answers (`examples/trap-repo/labels.yml`) are
committed before the detectors too, so TraceLoop cannot be tuned to pass its own
exam. `traceloop bench` scores the current build against the labels and prints
every metric. The results slide reports the real numbers, including misses.

## The trap repo

`examples/trap-repo` is a small TypeScript app (login lockout, cart and stock,
notes) with planted cases. Each case has its right answer in `labels.yml`.

| Trap | Count | Right answer |
|------|-------|--------------|
| Weak tests: always passes, no assertion, checks status but not message, checks a mock was called but not the result, wrong boundary, swallowed error, empty snapshot, wrong function under the right ID, copied constant, skipped test | 10 | Weak |
| Good tests (controls) | 10 | Verified |
| Meaning changes: number (5 → 3), unit, added "not", "shall" → "should", "more than" → "at least", new condition | 6 | Re-verify, pointing at the stale test line |
| Harmless edits: spacing, punctuation, a one-letter typo (controls) | 3 | No change |
| Code changed, tests not updated | 3 | Weak (stale evidence) |
| Unrelated PRs while old untested promises exist | 3 | Check passes |
| Untagged tests that run a criterion's code | 6 | Link suggested to the right criterion |

## Metrics and targets

| Metric | Measured on | Target |
|--------|-------------|--------|
| Weak-test catch rate | 10 weak tests | At least 8 of 10 |
| False Weak on good tests | 10 good tests | At most 1 of 10 |
| Drift catch rate | 6 meaning changes | 6 of 6 |
| Right stale-line pointer | 6 meaning changes | At least 5 of 6 |
| Harmless edits ignored | 3 controls | 3 of 3 |
| Stale-code catch rate | 3 code changes | At least 2 of 3 |
| Fair gate false blocks | 3 unrelated PRs | 0 of 3 |
| Link suggestion precision | 6 untagged tests | At least 4 of 6 correct |
| AI citations that check out | Every AI answer in the run | Report the share; unchecked ones are never shown as fact |
| Run time on GitHub's standard runner | Trap repo | TraceLoop step under 30 s; mutation step under 5 min |

Each catch rate is reported twice, once with deterministic checks only and once
with AI added, so the slides show exactly what the AI contributes.

## How each metric is counted

- **Weak-test catch rate**: a weak trap counts as caught when its criterion ends
  Weak. Weak from an AI answer counts only in the "with AI" column, and only when
  its citations check out.
- **False Weak on good tests**: a control counts as a false alarm when its
  criterion ends in any status other than Verified.
- **Drift catch rate**: a meaning change counts as caught when the criterion ends Re-verify.
- **Right stale-line pointer**: the stale lines TraceLoop lists must include the
  line named in `labels.yml`.
- **Harmless edits ignored**: the criterion must not be Re-verify.
- **Stale-code catch rate**: the criterion must end Weak with stale-evidence evidence.
- **Fair gate false blocks**: the check must pass on a PR that touches none of the
  old untested promises.
- **Link suggestion precision**: the top suggestion for each untagged test must be
  the criterion named in `labels.yml`.

## Adversarial suite (added 18 Dec 2026)

`packages/engine/test/adversarial-*.test.ts` attacks each detector with
planted cases and a correct control next to each one. These were written
after the detectors existed, so unlike the trap repo they are regression
tests, not a blind exam. Every case must keep passing, and a fix may never
weaken a detector to make a case pass.

| Detector | Planted cases | Controls |
|----------|---------------|----------|
| Assertion check (JS/TS, Python) | 22 tests that can never fail | 29 correct tests in the same shapes |
| Drift | 13 one-word meaning flips | 13 harmless rewordings |
| Mutation evidence | Windows, absolute and sandbox paths; same-named tests; shared code between promises; timeouts | the same report with clean paths |
| AI citations | multi-line assertions, ranges, trivial lines, other tests, path spellings | |

Before the hardening pass: 3 of 22, 23 of 29, 3 of 13 and 1 of 13. After: all.

## Self-validation and external validation

- **Self**: TraceLoop's own `requirements.md` holds 26 promises. The target at
  feature freeze is 26 of 26 Verified on TraceLoop's own report.
- **External**: 2 or 3 projects we did not write, at least one tested with Jest
  (mutation evidence on) and one with pytest (no mutation, the honest
  "no mutation evidence" path). We report parse success, links found, false Weak
  on their existing tests, and run time.

## Results

The latest scores are written to `bench/results/` and to `bench.json` on the
`traceloop-data` branch. See `bench/README.md` for each run.
