# Getting started

TraceLoop runs in any GitHub repo whose tests can write JUnit XML. Mutation evidence needs a JS/TS project with Stryker.

## One command (JS/TS)

In the root of a JS/TS repo (Vitest, Jest or node:test), run:

```bash
npx -y https://codeload.github.com/SujitSaiY2007/TraceLoop/tar.gz/main init
```

It adds `.github/workflows/traceloop.yml` (tests with a JUnit report, a Stryker mutation run, then the TraceLoop check), `.github/workflows/traceloop-dashboard.yml` (the Promise Map on GitHub Pages), a starter `requirements.md` and `stryker.config.json`, and installs the devDependencies it needs with your package manager. It never overwrites `requirements.md`, keeps any file that already exists (`--force` replaces them) and `--dry-run` shows the changes first. Then commit, push, and turn on Pages once (Settings > Pages > Source: GitHub Actions).

## Starting from scratch

`npx -y https://codeload.github.com/SujitSaiY2007/TraceLoop/tar.gz/main new my-app` creates a small TypeScript project with two promises, the tests that prove them and TraceLoop already wired in. Both promises come out Verified with 14 of 14 mutants caught.

**Options** (for `init` and `new`): `--ref <tag or SHA>` pins the TraceLoop version the workflows use (default `main`), `--no-mutation`, `--no-dashboard`, `--no-install`. Run with `--help` for the full list. Once the `traceloop` package is on npm, the command shortens to `npx traceloop init`.

## By hand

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

   Inputs: `requirements`, `junit` (glob), `mutation`, `working-directory`, `name`, `title`, `block-on-weak`, `comment`, `save-report`, `data-branch`, `bench`, `dashboard-url`, `llm-provider` (`gemini` default, or `anthropic`), `llm-api-key`, `llm-model` (default `gemini-3.5-flash-lite`, or `claude-opus-5-5` for anthropic), `github-token`. See [action.yml](../action.yml).

For Stryker, use `coverageAnalysis: "perTest"` and `disableBail: true`, so TraceLoop can tell which promise's tests caught each mutant ([ADR 0004](adr/0004-read-stryker-report.md)).

## Run it locally

From a clone of this repo:

```bash
npm ci && npm run build
node packages/engine/dist/cli.js check --junit "reports/*.xml" --mutation reports/mutation/mutation.json
```

## The AI explainer (optional, free)

The explainer reads each linked test clause by clause and cites the lines it relies on. TraceLoop checks every citation, and the answer is shown as advice only: it never fails or clears a check ([ADR 0002](adr/0002-ai-never-blocks.md)).

Get a free Gemini key from [Google AI Studio](https://aistudio.google.com/apikey) (no card) and save it as the `GEMINI_API_KEY` repo secret. Calls are paced 7 s apart and capped at 20 per run, and answers are cached on the data branch, so reruns cost nothing.
