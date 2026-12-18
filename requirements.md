# TraceLoop requirements

These are TraceLoop's own promises. TraceLoop checks itself against this file on
every pull request, so each promise below must be proven by a passing test whose
name carries its ID (for example `test('REQ-3.1 flags a test with no assertions')`).

Format rules, which TraceLoop also asks of its users:

- One requirement per `##` heading, one acceptance criterion per bullet.
- Each bullet starts with its ID and follows the EARS pattern ("WHEN …, THE SYSTEM SHALL …").
- Numbers are written as digits and each criterion holds one condition, so a change in meaning is easy to detect.

## REQ-1 Read the inputs
Why: every later check depends on reading requirements and test results exactly.

- REQ-1.1 WHEN TraceLoop reads requirements.md, THE SYSTEM SHALL record every criterion's ID, wording and meaning words.
- REQ-1.2 WHEN two criteria share an ID, THE SYSTEM SHALL stop with an error that names the ID and both line numbers.
- REQ-1.3 WHEN TraceLoop reads JUnit XML from Vitest, Jest or pytest, THE SYSTEM SHALL record every test's name, file and result.
- REQ-1.4 WHEN a test name or class name contains a criterion ID written as REQ-4.1 or REQ_4_1, THE SYSTEM SHALL link that test to the criterion.
- REQ-1.5 WHEN a report names a file with backslashes, an absolute path or a Stryker sandbox path, THE SYSTEM SHALL match it to the same repo file.

## REQ-2 Verify every criterion and gate the merge fairly
Why: a promise counts as kept only when a passing test proves it, and a pull request is judged only on the promises it touches.

- REQ-2.1 WHEN every linked test passed and no evidence check found a problem, THE SYSTEM SHALL mark the criterion Verified.
- REQ-2.2 WHEN any linked test failed, THE SYSTEM SHALL mark the criterion Failing.
- REQ-2.3 WHEN no test is linked to a criterion, THE SYSTEM SHALL mark the criterion Untested.
- REQ-2.4 WHEN TraceLoop runs on a pull request, THE SYSTEM SHALL keep exactly 1 TraceLoop comment on it and update that comment on every push.
- REQ-2.5 WHEN a criterion is Failing, Untested or Re-verify, THE SYSTEM SHALL fail the check only if the pull request touches that criterion.

## REQ-3 Check that each test really checks its promise
Why: a passing test that asserts nothing proves nothing.

- REQ-3.1 WHEN a linked test has no assertions or only trivial ones, THE SYSTEM SHALL mark the criterion Weak.
- REQ-3.2 WHEN a Stryker mutation report is given, THE SYSTEM SHALL link each mutant to criteria through the tests that ran it.
- REQ-3.3 WHEN a mutant that a criterion's tests ran survived, THE SYSTEM SHALL mark the criterion Weak and name the file and line.
- REQ-3.4 WHEN no mutation report is given, THE SYSTEM SHALL say "no mutation evidence" instead of guessing.
- REQ-3.5 WHEN the AI explains a criterion, THE SYSTEM SHALL give an answer for each clause with a cited test line or "not checked".
- REQ-3.6 WHEN a cited line is missing or holds no assertion, THE SYSTEM SHALL mark the AI answer unverified.
- REQ-3.7 WHEN no AI key is set, THE SYSTEM SHALL skip the AI step quietly and reuse cached answers for unchanged pairs.
- REQ-3.8 WHEN every assertion in a linked test can never run or never fail (after a return, in a function nobody calls, in a callback nobody awaits, or only inside a catch or an if), THE SYSTEM SHALL mark the criterion Weak.
- REQ-3.9 WHEN one criterion's tests caught a mutant that another criterion's tests only ran, THE SYSTEM SHALL credit only the criterion whose tests caught it.

## REQ-4 Catch promises whose meaning changed
Why: when a promise changes, the old proof no longer proves it.

- REQ-4.1 WHEN a criterion's wording changes beyond a harmless edit, THE SYSTEM SHALL mark the criterion Re-verify.
- REQ-4.2 WHEN an edit only changes spacing, case, punctuation or fixes 1 misspelt word, THE SYSTEM SHALL not mark the criterion Re-verify.
- REQ-4.3 WHEN a criterion's meaning changes, THE SYSTEM SHALL name the change, for example "5 → 3".
- REQ-4.4 WHEN a criterion's meaning changes, THE SYSTEM SHALL list every linked-test line that still holds the old value.
- REQ-4.5 WHEN a linked test changed in the same pull request, passes and no longer holds the old value, THE SYSTEM SHALL clear Re-verify.
- REQ-4.6 WHEN code behind a criterion changed and a mutant on a changed line survived, THE SYSTEM SHALL mark the criterion Weak with stale evidence.
- REQ-4.7 WHEN an edit only rewrites a limit, number or contraction in equal words ("at most" to "no more than", "five" to a digit, "can't" to "cannot"), THE SYSTEM SHALL not mark the criterion Re-verify.
- REQ-4.8 WHEN a one-word edit turns a word into its opposite, such as "lock" to "unlock", THE SYSTEM SHALL mark the criterion Re-verify.
- REQ-4.9 WHEN a criterion keeps its wording under a new ID, THE SYSTEM SHALL name the old ID that its tests still use.

## REQ-5 Show where each promise is built and how it is proven
Why: reviewers need to see the evidence, not only a verdict.

- REQ-5.1 WHEN TraceLoop writes a report, THE SYSTEM SHALL save the evidence graph of requirements, criteria, tests, code lines, results and evidence.
- REQ-5.2 WHEN an untagged test covers code lines that belong to a criterion, THE SYSTEM SHALL suggest a link to that criterion.
- REQ-5.4 WHEN an untagged test checks code holding the value that an untested criterion names, THE SYSTEM SHALL suggest a link to that criterion.
- REQ-5.3 WHEN a user opens the dashboard, THE SYSTEM SHALL show the Promise Map coloured by status and open a criterion's evidence on click.

## REQ-6 Measure TraceLoop against known answers
Why: the benchmark targets were fixed before the detectors were written, so the scores are honest.

- REQ-6.1 WHEN `traceloop bench` runs, THE SYSTEM SHALL score TraceLoop against labels.yml and print every metric.

## REQ-7 Set up TraceLoop in one step
Why: a team should get proof, not passing tests, by running one command, not by copying YAML.

- REQ-7.1 WHEN `traceloop init` runs in a JS/TS repo, THE SYSTEM SHALL add a workflow that runs the tests with a JUnit report, runs Stryker and runs the TraceLoop Action.
- REQ-7.2 WHEN `traceloop init` runs, THE SYSTEM SHALL use the repo's own package manager and test runner in the workflow.
- REQ-7.3 WHEN a file that `traceloop init` would write already exists, THE SYSTEM SHALL keep it, and SHALL never overwrite requirements.md.
- REQ-7.4 WHEN `traceloop init` runs in a repo with a GitHub remote, THE SYSTEM SHALL add the Promise Map dashboard workflow and link the PR comment to that repo's Pages URL.
- REQ-7.5 WHEN `traceloop new` runs, THE SYSTEM SHALL create a project whose tests name every starter promise.
