<p align="center">
  <img src="docs/brand/traceloop-logo.png" alt="TraceLoop logo" width="260" />
</p>

<h1 align="center">TraceLoop</h1>

<p align="center">
  <b>Passing tests aren't proof. TraceLoop is.</b><br />
  A GitHub Action that proves, from real test runs, that every promise in your spec is actually kept.
</p>

<p align="center">
  <a href="https://github.com/SujitSaiY2007/TraceLoop/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/SujitSaiY2007/TraceLoop/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
  <a href="https://sujitsaiy2007.github.io/TraceLoop/"><img alt="Promise Map" src="https://img.shields.io/badge/Promise%20Map-live-00e2a0?labelColor=0d1019" /></a>
  <a href="requirements.md"><img alt="Self-check" src="https://img.shields.io/badge/self--check-38%2F38%20hard%20checks-00e2a0?labelColor=0d1019" /></a>
  <img alt="Unit tests" src="https://img.shields.io/badge/unit%20tests-130%20passing-00e2a0?labelColor=0d1019" />
  <img alt="AI never blocks" src="https://img.shields.io/badge/AI-advice%20only%2C%20never%20blocks-f8b000?labelColor=0d1019" />
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-f86800?labelColor=0d1019" /></a>
</p>

<p align="center">
  <a href="https://sujitsaiy2007.github.io/TraceLoop/demo.mp4"><b>▶ Watch the 2-minute demo</b></a> ·
  <a href="https://sujitsaiy2007.github.io/TraceLoop/"><b>Open the live dashboard</b></a> ·
  <a href="#use-it-in-your-project"><b>Use it in your project</b></a> ·
  <a href="docs/README.md"><b>Docs</b></a>
</p>

---

## AI wrote the tests. Who checks them?

Teams now write a spec, hand it to an AI agent, and merge when CI turns green. But green CI only says the tests *ran*. It does not say that they check the thing the spec promised.

A test can pass while asserting nothing. A requirement can change from "5 attempts" to "3" while the old test keeps passing. Code can change under a test that never notices. Every one of these merges with a green tick.

**TraceLoop closes that gap.** It treats each acceptance criterion as a promise and asks for proof.

## TraceLoop in 30 seconds

1. **You write promises** in `requirements.md`, one ID per acceptance criterion (Kiro and Spec Kit files work as they are).
2. **Your tests name the promise** they prove: `test('REQ-1.2 locks after 5 failures', …)`.
3. **On every pull request, TraceLoop checks the proof is real:** the linked tests pass, they really assert something, mutants in the code they run get caught, and the promise has not quietly changed meaning since the tests were written.
4. **You get one PR comment** saying which promises the PR kept, broke or changed, and a **Promise Map** dashboard of the whole project.
5. **The merge check is fair:** it fails only for promises the PR touched, and only on deterministic evidence. AI explains, it never blocks.

> *Codecov tells you which lines ran. TraceLoop proves which promises you kept.*

## See it in action

**Ordinary CI is green. TraceLoop is not.** A real pull request ([#13](https://github.com/SujitSaiY2007/TraceLoop/pull/13)) where the spec changed from 5 failed sign-ins to 3, and nobody updated the test:

<p align="center"><img src="docs/images/pr-comment.png" alt="TraceLoop PR comment: ordinary CI passed, TraceLoop failed because REQ-1.2 changed meaning and its tests still hold the old value" width="900" /></p>

**The Promise Map.** One tile per promise, coloured by what the evidence says. Click a tile to see exactly why.

<p align="center"><img src="docs/images/promise-map.png" alt="Promise Map dashboard with tiles for each requirement and an evidence panel" width="900" /></p>

**The whole lifecycle, guarded.** Deadlines make teams skip reviews. TraceLoop re-proves every promise on every push, from the first requirement to long after the merge.

<p align="center"><img src="docs/images/lifecycle.png" alt="Project lifecycle: promise written, test linked, proof checked, merge gated, drift watched" width="900" /></p>

<sub>Screenshots are from the [trap repo](examples/trap-repo), a small app with deliberately weak tests. TraceLoop's own live dashboard is at <https://sujitsaiy2007.github.io/TraceLoop/>.</sub>

## Why ordinary CI is not enough

Four real, open pull requests on the trap repo. Ordinary CI is green on all four ([full comments](docs/demo/README.md)):

| Pull request | Ordinary CI | TraceLoop |
|---|---|---|
| [#12](https://github.com/SujitSaiY2007/TraceLoop/pull/12) "Speed up the lockout test": the test now only checks `expect(auth).toBeDefined()` | ✓ green | ✕ REQ-1.2 **Weak**: only an existence check |
| [#13](https://github.com/SujitSaiY2007/TraceLoop/pull/13) "Lock accounts after 3 failed sign-ins": only requirements.md changed | ✓ green | ✕ REQ-1.2 **Re-verify**: `5 → 3`, and `test/login.test.ts:28` still holds 5 |
| [#14](https://github.com/SujitSaiY2007/TraceLoop/pull/14) "Let admin accounts skip the lockout": code changed, tests did not | ✓ green | ✕ REQ-1.2 **Weak**: a mutant on the changed line survived (stale evidence) |
| [#15](https://github.com/SujitSaiY2007/TraceLoop/pull/15) "Show a word count on notes": an unrelated change | ✓ green | ✓ **passes**: old untested promises are listed but do not block |

## How it works

```mermaid
flowchart LR
  R["requirements.md<br/>(or Kiro / Spec Kit spec)"] --> E
  T["Test results<br/>(JUnit XML)"] --> E
  M["Mutation report<br/>(Stryker, optional)"] --> E
  H["Last report<br/>(traceloop-data branch)"] --> E
  E["TraceLoop engine<br/>link · verify · evidence · drift"] --> C["PR comment<br/>+ merge check"]
  E --> D["Promise Map<br/>(GitHub Pages)"]
  E -. "advice only" .-> A["AI explainer<br/>(free Gemini tier)"]
```

No server and no database: the Action runs inside your CI, stores each report as JSON on a `traceloop-data` branch, and a static dashboard reads it ([ADR 0001](docs/adr/0001-no-server.md)).

| Feature | What it proves | Can fail a PR | AI part (advice only) |
|---|---|---|---|
| **1. Criterion verification and fair gate** | Every criterion has a passing linked test | Yes, only for promises the PR touches | None |
| **2. Evidence check** | Each test really checks its promise | No assertions, trivial ones, or surviving mutants the promise's tests ran | Clause-by-clause check; TraceLoop verifies every line the AI cites |
| **3. Semantic drift** | A changed promise is proven again | Numbers, units, "not", "shall"/"should" changed; stale test lines | None |
| **4. Evidence graph and Promise Map** | Where each promise is built and how it is proven | None | None |

**Three rules hold everywhere**

1. Only deterministic checks can fail a PR. AI never blocks and never clears a status ([ADR 0002](docs/adr/0002-ai-never-blocks.md)).
2. Where TraceLoop has no evidence, it says "no evidence" instead of guessing.
3. Every feature is measured against labels written before its detector ([benchmarks](docs/benchmarks.md)).

<details>
<summary><b>The five statuses</b></summary>

| Status | Meaning | Blocks the merge? |
|---|---|---|
| Verified | Every linked test passed and no evidence check found a problem | No |
| Weak | Tests pass, but a test has no real assertion, or mutants its tests ran survived | Only with `block-on-weak`, and never when only the AI says so |
| Failing | A linked test failed | Yes, when the PR touches the promise |
| Untested | No test is linked | Yes, when the PR adds or changes the criterion |
| Re-verify | Its meaning changed and no linked test was updated to match | Yes, until a linked test is updated and passes |

</details>

## Built with TraceLoop: two case studies

We built two small projects with TraceLoop switched on from the first commit. In both, ordinary tests were green while TraceLoop flagged weak proof, and the tests were fixed before merge.

| | [ShelfLife](https://github.com/SujitSaiY2007/ShelfLife) | [SplitFair](https://github.com/SujitSaiY2007/SplitFair) |
|---|---|---|
| What it is | Pantry API that warns before food expires (Node) | Group bill splitter, down to the last cent (React) |
| Promises kept | **18 of 18** | **16 of 16** |
| Mutation score | **95.7%** | 81% → **100%** |
| What TraceLoop caught | PR 3: tests green, but 5 touched promises Weak because routing mutants survived. PR 5: failed twice (REQ-3.4, 3.5) for an unpinned route method, a redundant sort tie-break and an unreachable null check. | First push: all 21 tests passed, yet only 8 of 16 promises were kept. Split, settle-up, saving and summary mutants survived. |
| Live Promise Map | [Open](https://sujitsaiy2007.github.io/ShelfLife/) | [Open](https://sujitsaiy2007.github.io/SplitFair/) |

<p align="center">
  <img src="docs/images/shelflife-pr.png" alt="ShelfLife PR comment: 18 of 18 promises kept" width="440" />
  <img src="docs/images/splitfair-pr.png" alt="SplitFair PR comment: 16 of 16 promises kept" width="440" />
</p>

## Results

Every number comes from a command in this repo, and every target was fixed before the detector it measures. [Full results and method](docs/results.md).

| What we measured | Result |
|---|---|
| **TraceLoop checks itself** (38 promises in [requirements.md](requirements.md)) | **38 of 38** pass the deterministic checks. The AI explainer, as advice, currently calls 3 tests only partly proof (which ones varies between runs), so the live dashboard shows **35 of 38**. We leave that visible. |
| Self-check over time | 11 of 26 kept at PR 4 → 38 of 38 on the hard checks today |
| Weak tests caught on the blind trap repo | **9 of 10** deterministic, **10 of 10** with the AI explainer |
| False alarms on good tests | **0 of 10** deterministic (the AI raised 1, as advice only) |
| Meaning changes caught / harmless edits ignored | **6 of 6** / **3 of 3** |
| Stale code caught | **3 of 3** |
| Fair gate false blocks | **0 of 3** |
| Adversarial suite (hand-built attacks, before → after hardening) | Weak tests 3 → **22 of 22**, meaning flips 3 → **13 of 13**, controls 23 → **29 of 29** |
| External tests read (humanize, python-slugify, minimist, qs) | **291** tests; 65 wrong flags found and fixed, 0 left |
| Speed on the trap repo | TraceLoop **0.04 s**, Stryker 8 s |

## Use it in your project

**1. Set up.** In the root of a JS/TS repo (Vitest, Jest or node:test), run:

```bash
npx -y https://codeload.github.com/SujitSaiY2007/TraceLoop/tar.gz/main init
```

It adds the TraceLoop and Promise Map workflows, a starter `requirements.md` and `stryker.config.json`, and installs what it needs. It never overwrites `requirements.md`, and `--dry-run` shows the changes first. Commit, push, and turn on Pages once (Settings › Pages › Source: GitHub Actions). Starting from scratch? Run the same command with `new my-app` instead of `init` for a small TypeScript project with two promises already proven.

**2. Write your promises.** Give each acceptance criterion an ID in `requirements.md`:

```markdown
- REQ-1.2 WHEN a user fails to sign in 5 times in a row, THE SYSTEM SHALL lock the account.
```

Already using Kiro (`.kiro/specs/*/requirements.md`) or Spec Kit (`specs/*/spec.md`)? Point TraceLoop at that file as it is.

**3. Name the promise in the test.** `test('REQ-1.2 locks after 5 failures', …)` or `def test_REQ_1_2_locks():`.

**4. Open pull requests as usual.** Each PR gets one TraceLoop comment with every touched promise marked Verified, Weak, Failing, Untested or Re-verify. The check fails only when a promise the PR touches is Failing, Untested or Re-verify (Weak blocks only if you turn on `block-on-weak`). The Promise Map on GitHub Pages shows the whole project.

**Optional:** add a free Gemini key (`GEMINI_API_KEY` secret) for the AI explainer. It only gives advice and never blocks.

Any test runner that writes JUnit XML works (Vitest, Jest, node:test, pytest). Mutation evidence and the one-command setup are JS/TS. To wire the Action by hand, see [Getting started](docs/getting-started.md).

## Honest limits

- Mutation evidence is JS/TS only (Stryker). Other languages get the pass, assertion and drift checks.
- A test that calls the wrong function under the right ID (trap REQ-3.6) is caught only by the AI explainer, which never blocks.
- Link suggestions are hints: 6 of 20 in a leave-one-out test. TraceLoop does not guess when it has no value to go on.
- Mutating TraceLoop's own engine takes over 10 minutes, so its self-check runs without mutation evidence (`npm run mutation:self` runs it by hand).
- node:test JUnit output has no file path, so those tests' assertions are "not analysed".

## Repository layout

```
requirements.md        TraceLoop's own 38 promises
action.yml             the GitHub Action (node24)
packages/engine        pure TypeScript logic and the CLI, no GitHub code
packages/action        GitHub glue; dist/index.js is committed
packages/dashboard     React + Vite Promise Map
packages/init          `traceloop init` / `traceloop new`; dist/traceloop.mjs is committed
examples/trap-repo     small app with planted traps, labels.yml and 4 demo PRs
bench/external         assertion check on four open-source test suites
docs/                  getting started, results, benchmarks, ADRs, demo comments, brand
```

## Team

Built for **Hacksphere 2026** (Software Development) by students of the **School of Computer Science and Engineering (SCOPE), VIT**:

- **Sujit Sai Y** (lead)
- **Ramsrivathsan R**
- **Utkarsh Saxena**

## Contributing and license

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: the one house rule is that every test names the promise it proves. Released under the [MIT License](LICENSE).

 
