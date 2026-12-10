# The four demo PRs

Each demo is a scripted pull request on the trap repo (`examples/trap-repo/prs/*.yml`). Ordinary CI runs the tests; TraceLoop runs on the same commit. Produced by `traceloop demo`.

| Demo | Ordinary CI | TraceLoop | Expected | Matches |
|---|---|---|---|---|
| [Speed up the lockout test](1-always-passing-test.md) | ✓ green | ✕ fails: REQ-1.2 weak | failed, REQ-1.2 weak | yes |
| [Lock accounts after 3 failed sign-ins](2-requirement-changed.md) | ✓ green | ✕ fails: REQ-1.2 reverify | failed, REQ-1.2 reverify | yes |
| [Let admin accounts skip the lockout](3-code-changed-tests-not.md) | ✓ green | ✕ fails: REQ-1.2 weak | failed, REQ-1.2 weak | yes |
| [Show a word count on notes](4-unrelated-change.md) | ✓ green | ✓ passes | passed | yes |

## Speed up the lockout test

A developer "simplifies" the REQ-1.2 test so it runs faster. It still calls signIn 5 times, but now only checks that the auth service exists.

Comment: [1-always-passing-test.md](1-always-passing-test.md)

## Lock accounts after 3 failed sign-ins

Security asks for a stricter lockout. The product owner edits requirements.md, but nobody updates the code or the test. Every test still passes.

Comment: [2-requirement-changed.md](2-requirement-changed.md)

## Let admin accounts skip the lockout

Support staff keep locking themselves out, so a developer adds an admin bypass to the lock check. The existing tests still pass because none of them uses an admin account.

Comment: [3-code-changed-tests-not.md](3-code-changed-tests-not.md)

## Show a word count on notes

A new helper and its test. The sharing promises (REQ-4) still have no tests, but this PR does not touch them, so the fair gate lets it through and lists the old debt without blocking.

Comment: [4-unrelated-change.md](4-unrelated-change.md)

