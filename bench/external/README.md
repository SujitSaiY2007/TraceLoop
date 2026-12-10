# External validation: the assertion check on other people's tests

The trap repo was written by us, so it cannot tell whether TraceLoop's assertion check works on real code. Here TraceLoop reads the published test suites of four open-source projects. It finds every test and asks the same question it asks in CI: does this test hold a real assertion?

| Project | Source | Test style |
|---|---|---|
| humanize 4.17.0 | PyPI sdist | pytest, parametrize, pytest-benchmark |
| python-slugify 9.2.1 | PyPI sdist | pytest + unittest |
| minimist 1.2.8 | npm tarball | tape |
| qs 6.17.2 | npm tarball | tape with nested `t.test` |

**Method.** The test files are read as data. No package is installed and no test is run: this sandbox refuses to run downloaded code. Every test the check flagged was then reviewed by hand. Rerun it with:

```
npx tsx bench/external/static-check.ts humanize <dir>/tests qs <dir>/test ...
```

## Results

| Project | Tests found | Flagged before the fixes | Flagged after | Wrong flags after (hand review) |
|---|---|---|---|---|
| humanize | 70 | 29 | 15 | 0 |
| python-slugify | 141 | 4 | 1 | 0 |
| minimist | 61 | 34 | 0 | 0 |
| qs | 19 | 14 | 0 | 0 |
| **Total** | **291** | **81** | **16** | **0** |

Before the fixes, 65 of the 81 flags were wrong (22% of all 291 tests). TraceLoop would have called those promises Weak for no reason. The real code exposed five gaps, each now fixed and covered by a REQ-3.1 unit test:

1. **tape assertions** (`t.equal`, `t.deepEqual`, `t.ok`, `st.deepEqual`) were not recognised. Only ava's `t.is` family was.
2. **Bracket calls** such as `st['throws'](...)` in qs were not recognised.
3. **Multi-line Python signatures** (`def test_x(\n    value: int,\n) -> None:`) ended the body at the closing line, so the asserts below were never seen.
4. **`with self.assertRaises(...)`** was missed: the old pattern only matched `self.assert…` at the start of a line.
5. **Asserting helpers in Python** (`assert_equal_datetime(...)`) were not counted. The JavaScript side already counted them.

**The 16 flags that remain are correct:**

- humanize's 15 pytest-benchmark tests only time a function and assert nothing.
- python-slugify's `test_readme_examples` runs the README's code blocks with no assertion.

TraceLoop is right to say that tests like these prove no promise.

## What this does not cover

- **JUnit reading** is tested on real output from Vitest, Jest (jest-junit), pytest (both JUnit families) and node:test, kept in `packages/engine/test/fixtures/junit/`. These four suites were not run here.
- **Mutation evidence and link suggestions** need the suites to run under Stryker, so they are measured on the trap repo only. The link threshold (0.25) was chosen on the trap repo.
