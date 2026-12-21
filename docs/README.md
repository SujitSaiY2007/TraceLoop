# TraceLoop docs

| Doc | What is in it |
|---|---|
| [Getting started](getting-started.md) | One-command setup, wiring the Action by hand, Kiro and Spec Kit specs, the optional AI explainer, running locally |
| [Results](results.md) | Every benchmark number, how it was measured, and what TraceLoop still misses |
| [Benchmarks](benchmarks.md) | The metrics and targets, fixed on day 1 before any detector was written |
| [Demo PRs](demo/README.md) | The four demo pull requests and the exact comment TraceLoop posted on each |
| [Decision records](adr/) | Why there is no server, why AI never blocks, why IDs are the link, how Stryker reports are read |
| [Brand](brand/) | The TraceLoop logo |

Elsewhere in the repo:

- [requirements.md](../requirements.md): TraceLoop's own 38 promises, checked by TraceLoop on every PR.
- [examples/trap-repo](../examples/trap-repo/README.md): the small app with planted weak tests that the benchmark runs on.
- [bench/external](../bench/external/README.md): the assertion check on 291 tests from four open-source projects.
- [action.yml](../action.yml): every Action input.
