# TraceLoop

**Codecov tells you which lines ran. TraceLoop proves which promises you kept.**

TraceLoop is a GitHub Action that reads a project's acceptance criteria from
`requirements.md`, links each one to the tests that prove it, and checks that the
proof is real: the tests pass, they actually assert something, mutants in the
code they run get caught, and the promise has not quietly changed meaning since
the tests were written. Every pull request gets one comment that says which
promises it kept, broke or changed.

> Status: under construction for Hacksphere 2026. TraceLoop is built with
> TraceLoop: its own 26 promises are in [requirements.md](requirements.md), and
> every PR in this repo is checked by the TraceLoop code in that PR.

## The four features

| Feature | What it proves | Can fail a PR | AI part (advice only) |
|---|---|---|---|
| 1. Criterion verification and fair gate | Every criterion has a passing linked test | Yes, only for promises the PR touches | None |
| 2. Evidence check | Each test really checks its promise | No assertions or trivial ones; mutants its tests ran that survived | Clause-by-clause explanation; every cited line is verified |
| 3. Semantic drift | A changed promise is proven again | Numbers, units, "not", "shall"/"should" changed; stale test lines | Plain summary of the change |
| 4. Evidence graph and Promise Map | Where each promise is built and how it is verified | None | None |

Three rules hold everywhere:

1. Only deterministic checks can fail a PR. AI never blocks and never clears a status.
2. Where TraceLoop has no evidence, it says "no evidence" instead of guessing.
3. Every feature has a measured benchmark ([benchmarks.md](benchmarks.md)) and a
   demo where ordinary CI is green but TraceLoop is not.

## Statuses

| Status | Meaning | Blocks the merge? |
|---|---|---|
| Verified | Every linked test passed and no evidence check found a problem | No |
| Weak | Tests pass, but a test has no real assertion, or mutants its tests ran survived | No by default (can be set to block) |
| Failing | A linked test failed | Yes, when the PR touches the promise |
| Untested | No test is linked | Yes, when the PR adds or changes the criterion |
| Re-verify | Its meaning changed and no linked test was updated to match | Yes, until fixed |

## Repo layout

```
requirements.md        TraceLoop's own 26 promises
benchmarks.md          metrics and targets, fixed before the detectors
action.yml             the Action (node24)
packages/engine        pure TypeScript logic, no GitHub code
packages/action        GitHub glue; dist/index.js is committed
packages/dashboard     React + Vite Promise Map on GitHub Pages
examples/trap-repo     small app with planted traps and their right answers
docs/adr               short decision records
```

## License

MIT
