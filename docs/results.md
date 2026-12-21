# Results

Every number below comes from a command in this repo, and every target was fixed before the detector it measures.

**Trap repo benchmark** ([labels.yml](../examples/trap-repo/labels.yml), written before the detectors; `traceloop bench`, run by CI on every PR).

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

**External validation.** TraceLoop's assertion check read 291 real tests from humanize, python-slugify, minimist and qs. The first pass found 65 wrong flags, which led to five fixes. After the fixes, the 16 flags that remain are all correct ([details](../bench/external/README.md)). The hardening pass above changed none of the 291 results.

**Link suggestions, leave one out.** In this test, each tagged trap-repo test was untagged in turn to see whether TraceLoop could suggest its promise back. Coverage overlap needs the promise to have other tests, so before this pass it scored 0 of 20. Promises with no tests now get a suggestion when the untagged test checks code holding the promise's own value (a number or quoted text, also through a named constant). That brings it to 6 of 20. The other 14 promises have no such value to go on, and TraceLoop does not guess.

**TraceLoop checks itself.** TraceLoop's own 38 promises are in [requirements.md](../requirements.md), and every PR in this repo was checked by the TraceLoop code in that PR. The self-check climbed from 11 of 26 promises kept (PR 4) to all 38 passing the deterministic checks, with 130 unit tests in CI. On main, the AI explainer also reads each test and currently calls 3 of them only partly proof (which ones varies between runs), so the live dashboard shows 35 of 38. That is advice, it never blocks, and we leave it visible.

**Case studies.** [ShelfLife](https://github.com/SujitSaiY2007/ShelfLife) (Node API) keeps 18 of 18 promises with a 95.7% mutation score. [SplitFair](https://github.com/SujitSaiY2007/SplitFair) (React) keeps 16 of 16 with 31 tests, and its mutation score went from 81% to 100% after TraceLoop flagged 8 Weak promises on a push where every test passed.

The targets behind these numbers are in [benchmarks.md](benchmarks.md).
