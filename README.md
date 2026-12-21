<p align="center"><img src="docs/brand/traceloop-logo.png" alt="TraceLoop logo. Passing tests aren't proof. TraceLoop is." width="320" /></p>

# TraceLoop

**Passing tests aren't proof. TraceLoop is.**

*Codecov tells you which lines ran. TraceLoop proves which promises you kept.*

**Demo video (2 min):** https://sujitsaiy2007.github.io/TraceLoop/demo.mp4

TraceLoop is a GitHub Action for spec-driven teams. It reads a project's acceptance criteria from `requirements.md` and links each one to the tests that name it. Then it checks that the proof is real:

- the linked tests pass;
- they really assert something;
- mutants in the code they run get caught;
- the promise has not quietly changed meaning since the tests were written.

Every pull request gets one comment saying which promises it kept, broke or changed. The merge check fails only for promises the PR touched.

TraceLoop is built with TraceLoop. Its own 38 promises are in [requirements.md](requirements.md), and every PR in this repo was checked by the TraceLoop code in that PR. The self-check climbed from 11 of 26 promises kept (PR 4) to all 38 passing the deterministic checks. On main, the AI explainer also reads each test and currently calls 4 of TraceLoop's own tests only partly proof (REQ-2.3, 4.8, 5.4, 6.1), so the live dashboard shows 34 of 38. That is advice, it never blocks, and we leave it visible.

**Built with TraceLoop from the first commit:** [ShelfLife](https://github.com/SujitSaiY2007/ShelfLife) (Node API, 18 of 18 kept, [live map](https://sujitsaiy2007.github.io/ShelfLife/)) and [SplitFair](https://github.com/SujitSaiY2007/SplitFair) (React app, 16 of 16 kept, [live map](https://sujitsaiy2007.github.io/SplitFair/)). In both, ordinary tests were green while TraceLoop flagged weak tests that were then fixed.

## Why ordinary CI is not enough

Here are four pull requests on the [trap repo](examples/trap-repo). Ordinary CI is green on all four ([full comments](docs/demo/README.md)):

| Pull request | Ordinary CI | TraceLoop |
|---|---|---|
| "Speed up the lockout test": the test now only checks `expect(auth).toBeDefined()` | ✓ green | ✕ REQ-1.2 Weak: only an existence check |
| "Lock accounts after 3 failed sign-ins": requirements.md changed, nothing else did | ✓ green | ✕ REQ-1.2 Re-verify: `5 → 3`, and `test/login.test.ts:28` still holds 5 |
| "Let admin accounts skip the lockout": code changed, tests did not | ✓ green | ✕ REQ-1.2 Weak: a mutant on the changed line survived (stale evidence) |
| "Show a word count on notes": an unrelated change | ✓ green | ✓ passes: old untested promises are listed but do not block |

## The four features

| Feature | What it proves | Can fail a PR | AI part (advice only) |
|---|---|---|---|
| 1. Criterion verification and fair gate | Every criterion has a passing linked test | Yes, only for promises the PR touches | None |
| 2. Evidence check | Each test really checks its promise | No assertions, trivial ones, or surviving mutants that the promise's tests ran | Clause-by-clause check; TraceLoop verifies every cited line |
| 3. Semantic drift | A changed promise is proven again | Numbers, units, "not", "shall"/"should" changed; stale test lines | None |
| 4. Evidence graph and Promise Map | Where each promise is built and how it is proven | None | None |

Three rules hold everywhere:

1. Only deterministic checks can fail a PR. AI never blocks and never clears a status ([ADR 0002](docs/adr/0002-ai-never-blocks.md)).
2. Where TraceLoop has no evidence, it says "no evidence" instead of guessing.
3. Every feature is measured against labels written before its detector ([benchmarks.md](benchmarks.md)).

## Statuses

| Status | Meaning | Blocks the merge? |
|---|---|---|
| Verified | Every linked test passed and no evidence check found a problem | No |
| Weak | Tests pass, but a test has no real assertion, or mutants its tests ran survived | Only with `block-on-weak`, and never when only the AI says so |
| Failing | A linked test failed | Yes, when the PR touches the promise |
| Untested | No test is linked | Yes, when the PR adds or changes the criterion |
| Re-verify | Its meaning changed and no linked test was updated to match | Yes, until a linked test is updated and passes |

## Use it in your repo

**One step.** In the root of a JS/TS repo (Vitest, Jest or node:test), run:

```bash
npx -y https://codeload.github.com/SujitSaiY2007/TraceLoop/tar.gz/main init
```

It adds `.github/workflows/traceloop.yml` (tests with a JUnit report, a Stryker mutation run, then the TraceLoop check), `.github/workflows/traceloop-dashboard.yml` (the Promise Map on GitHub Pages), a starter `requirements.md` and `stryker.config.json`, and installs the devDependencies it needs with your package manager. It never overwrites `requirements.md`, keeps any file that already exists (`--force` replaces them) and `--dry-run` shows the changes first. Then commit, push, and turn on Pages once (Settings > Pages > Source: GitHub Actions).

**Starting from scratch?** `npx -y https://codeload.github.com/SujitSaiY2007/TraceLoop/tar.gz/main new my-app` creates a small TypeScript project with two promises, the tests that prove them and TraceLoop already wired in. Both promises come out Verified with 14 of 14 mutants caught.

Options: `--ref <tag or SHA>` pins the TraceLoop version the workflows use (default `main`), `--no-mutation`, `--no-dashboard`, `--no-install`. Run with `--help` for the full list. Once the `traceloop` package is on npm, the command shortens to `npx traceloop init`.

### By hand

1. Write `requirements.md` with an ID on each criterion. EARS style works well:

   ```markdown
   ## REQ-1 Sign-in
   - REQ-1.2 WHEN a user fails to sign in 5 times in a row, THE SYSTEM SHALL lock the account.
   ```

   Already using a spec tool? Point `requirements` at its file as it is:
   - **Kiro** (`.kiro/specs/<feature>/requirements.md`): item 2 under "Requirement 1" is `REQ-1.2`.
   - **Spec Kit** (`specs/<feature>/spec.md`): functional requirements keep their IDs, `FR-001` (tests may write `FR-1` or `fr_001`).

2. Put the ID in the test name: `test('REQ-1.2 locks after 5 failures', …)` or `def test_REQ_1_2_locks():`.
3. Have your test runner write JUnit XML. Vitest, Jest (jest-junit), pytest and node:test are supported.
4. Add the Action after your tests:

   ```yaml
   permissions:
     contents: write        # reports on the traceloop-data branch
     pull-requests: write   # the PR comment
   steps:
     - uses: actions/checkout@v5
       with: { fetch-depth: 0 }
     - run: npx vitest run --reporter=junit --outputFile.junit=reports/junit.xml
     - run: npx stryker run --reporters json                 # optional: mutation evidence (JS/TS)
       continue-on-error: true
     - uses: SujitSaiY2007/TraceLoop@main
       if: ${{ !cancelled() }}
       with:
         junit: reports/junit.xml
         mutation: reports/mutation/mutation.json        # optional
         llm-provider: gemini                             # free tier (or anthropic)
         llm-api-key: ${{ secrets.GEMINI_API_KEY }}       # optional: AI explainer
   ```

   Inputs: `requirements`, `junit` (glob), `mutation`, `working-directory`, `name`, `title`, `block-on-weak`, `comment`, `save-report`, `data-branch`, `bench`, `dashboard-url`, `llm-provider` (`gemini` default, or `anthropic`), `llm-api-key`, `llm-model` (default `gemini-3.5-flash-lite`, or `claude-opus-5-5` for anthropic), `github-token`. See [action.yml](action.yml).

For Stryker, use `coverageAnalysis: "perTest"` and `disableBail: true`, so TraceLoop can tell which promise's tests caught each mutant ([ADR 0004](docs/adr/0004-read-stryker-report.md)).

**Locally:** `node packages/engine/dist/cli.js check --junit "reports/*.xml" --mutation reports/mutation/mutation.json`

## Results

Every number below comes from a command in this repo, and every target was fixed before the detector it measures.

**Trap repo benchmark** ([labels.yml](examples/trap-repo/labels.yml), written before the detectors; `traceloop bench`, run by CI on every PR).

| Metric | Deterministic only | With the AI explainer | Target |
|---|---|---|---|
| Weak tests caught | 9 of 10 | 10 of 10 | ≥ 8 |
| False Weak on good tests | 0 of 10 | 1 of 10 (advice only, never blocks) | ≤ 1 |
| Drift caught | 6 of 6 | | 6 |
| Right stale-line pointer | 6 of 6 | | ≥ 5 |
| Harmless edits ignored | 3 of 3 | | 3 |
| Stale code caught | 3 of 3 | | ≥ 2 |
| Fair gate false blocks | 0 of 3 | | 0 |
| Link suggestions correct | 6 of 6 | | ≥ 4 |
| Run time | TraceLoop 0.04 s, Stryker 8 s | | < 30 s, < 5 min |

The deterministic miss is REQ-3.6, a test that is tagged for pinning but calls the date sort. No syntax rule can see that, so it is the AI explainer's job. In the live Gemini run on 10 Dec (Actions run 48614816684), the explainer caught it with citations that TraceLoop verified. It also called one good test (REQ-2.4) Weak over a boundary nitpick. That is why AI answers are advice and never block a merge.

**Adversarial suite** (`packages/engine/test/adversarial-*.test.ts`). These are hand-built attacks on each detector, with a correct "control" test next to each trap. They were written after the detectors existed, so they are regression tests and not a blind exam like the trap repo. Each case was run on the code before and after the hardening pass:

| Attack | Before | After |
|---|---|---|
| Weak tests that look real: assertions after a `return`, in functions nobody calls, in unawaited `.then`/`setTimeout`/`.resolves`, only in a `catch` or an `if`, consts compared with consts, `expect.anything()`, Python tuple asserts, `assertTrue(True)` | 3 of 22 caught | 22 of 22 |
| Correct tests left alone: chai and should.js style, helpers inside `describe`, imported `expectX()` helpers, `if`/`else` that both assert | 23 of 29 | 29 of 29 |
| One-word edits that flip meaning: lock → unlock, increase → decrease, valid → invalid, min → max | 3 of 13 caught | 13 of 13 |
| Harmless rewordings: "five" → "5", "at most" → "no more than", "can't" → "cannot", two typos at once | 1 of 13 ignored | 13 of 13 |
| Mutation evidence with Windows, absolute and sandbox paths, same-named tests, shared code between promises | 4 of 14 tests pass | 14 of 14 |
| AI citations: multi-line assertions, ranges, trivial lines, path spellings | 2 of 7 tests pass | 7 of 7 |

**External validation.** TraceLoop's assertion check read 291 real tests from humanize, python-slugify, minimist and qs. The first pass found 65 wrong flags, which led to five fixes. After the fixes, the 16 flags that remain are all correct ([details](bench/external/README.md)). The hardening pass above changed none of the 291 results.

**Link suggestions, leave one out.** In this test, each tagged trap-repo test was untagged in turn to see whether TraceLoop could suggest its promise back. Coverage overlap needs the promise to have other tests, so before this pass it scored 0 of 20. Promises with no tests now get a suggestion when the untagged test checks code holding the promise's own value (a number or quoted text, also through a named constant). That brings it to 6 of 20. The other 14 promises have no such value to go on, and TraceLoop does not guess.

**Honest limits.**

- Mutation evidence is JS/TS only.
- Mutating TraceLoop's own engine takes more than 10 minutes, so it is manual (`npm run mutation:self`). The self-check therefore reports "no mutation evidence".
- The AI explainer needs a free Gemini key from [Google AI Studio](https://aistudio.google.com/apikey) (no card), saved as the `GEMINI_API_KEY` repo secret. It has run live on the trap repo (above) and on TraceLoop's own main branch. Free-tier calls are paced 7 s apart and capped at 20 per run, and answers are cached on the data branch, so reruns cost no calls.
- node:test JUnit output has no file path, so the assertions of those tests are "not analysed".
- A test that calls the wrong function under the right ID (REQ-3.6) is only caught by the AI explainer.

## Dashboard

Live: https://sujitsaiy2007.github.io/TraceLoop/

`packages/dashboard` is the Promise Map: one tile per promise, coloured by status, with a click-through evidence panel. It also has history, the benchmark and a table view, in light and dark mode. The `dashboard` workflow builds it from the `traceloop-data` branch after each CI run on main and uploads it as an artifact. It also deploys it to GitHub Pages when Pages is enabled. A Playwright test (REQ-5.3) drives it in Chromium on every PR.

## Repo layout

```
requirements.md        TraceLoop's own 38 promises
benchmarks.md          metrics and targets, fixed before the detectors
action.yml             the Action (node24)
packages/engine        pure TypeScript logic and the CLI, no GitHub code
packages/action        GitHub glue; dist/index.js is committed
packages/dashboard     React + Vite Promise Map
packages/init          `traceloop init` / `traceloop new`; dist/traceloop.mjs is committed
examples/trap-repo     small app with planted traps, labels.yml and 4 demo PRs
bench/external         assertion check on four open-source test suites
docs/demo              the four demo PR comments, produced by `traceloop demo`
docs/adr               short decision records
```

## License

MIT
