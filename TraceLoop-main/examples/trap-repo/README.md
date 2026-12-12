# Campus Notes (TraceLoop trap repo)

A small TypeScript app (sign-in lockout, cart and stock, notes) used to test
TraceLoop. Some of its tests are deliberately weak, and `labels.yml` holds the
right answer for every trap. The answers were written before TraceLoop's
detectors existed, so `traceloop bench` cannot be tuned to pass.

| Folder | What is in it |
|---|---|
| `src/` | The app |
| `test/` | Its tests: 10 good, 10 weak, 6 untagged |
| `requirements.md` | 23 promises; REQ-4 has no tests yet (old debt) |
| `labels.yml` | The right answer for every trap |
| `prs/` | The 4 scripted demo PRs where ordinary CI is green and TraceLoop is not |

## Run the tests

```sh
npm run test:junit   # writes reports/junit.xml
npm run mutation     # writes reports/mutation/mutation.json (Stryker, about 10 s)
```
