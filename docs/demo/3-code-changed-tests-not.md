<!-- traceloop:report -->
### TraceLoop · trap repo · demo: Let admin accounts skip the lockout: 9 of 23 promises kept · this PR touches 4

❌ **Check failed:** REQ-1.2 (Weak, and this repo blocks on deterministic Weak); REQ-1.3 (Weak, and this repo blocks on deterministic Weak); REQ-1.4 (Weak, and this repo blocks on deterministic Weak); REQ-1.6 (Weak, and this repo blocks on deterministic Weak).

| ID | Promise | Status | Evidence |
|---|---|---|---|
| REQ-1.2 | Lock the account (when a user fails to sign in 5 times in a row) | 🟡 Weak | code behind it changed and 1 of 10 mutants on the changed lines survived (stale evidence) (src/login.ts:65) |
| REQ-1.3 | Refuse with status 423 and the message "Account locked" (when a locke… | 🟡 Weak | code behind it changed and 1 of 10 mutants on the changed lines survived (stale evidence) (src/login.ts:65) |
| REQ-1.4 | Keep it locked for 15 minutes (when an account is locked) | 🟡 Weak | code behind it changed and 1 of 10 mutants on the changed lines survived (stale evidence) (src/login.ts:65) |
| REQ-1.6 | Reset the count of failed attempts to 0 (when a user signs in success… | 🟡 Weak | "REQ-1.6 a successful sign-in resets the failed attempts" only trivial assertions (compares a constant with a constant) (test/login.test.ts… |
| REQ-1.5 | Reject the password (when a user registers with a password shorter th… | 🟡 Weak | mutant at src/login.ts:77 survived: password.length < MIN_PASSWORD_LENGTH → password.length <= MIN_PASSWORD_LENGTH |
| REQ-2.5 | Put its quantity back in stock (when a user removes an item from the … | 🟡 Weak | "REQ-2.5 removing an item puts its quantity back in stock" has no assertions (test/cart.test.ts:40) |
| REQ-2.6 | Email a confirmation that states the amount due (when a user checks o… | 🟡 Weak | "REQ-2.6 checking out emails a confirmation with the amount due" only checks that a mock was called, never what it was called with or what … |
| REQ-2.7 | Take 10% off the cart total (when a user enters the code "STUDENT10") | 🟡 Weak | its tests ran 22 mutants and caught none of them (for example rate === undefined → true at src/cart.ts:82 survived) |
| REQ-3.4 | Remove it so it can no longer be opened (when a user deletes a note) | 🟡 Weak | "REQ-3.4 a deleted note can no longer be opened" can never fail: every assertion sits in a try whose catch swallows the failure (test/notes… |
| REQ-3.5 | Produce Markdown with the note title as the first heading (when a use… | 🟡 Weak | "REQ-3.5 exports a note as Markdown with its title as the first heading" only trivial assertions (snapshot of an empty value) (test/notes.t… |
| REQ-3.7 | Reject the note (when a user saves a note body longer than 10000 char… | 🟡 Weak | "REQ-3.7 a note body longer than 10000 characters is rejected" is skipped, so it proves nothing (test/notes.test.ts:63) |

**Not blocking:** 7 Weak (REQ-1.5, REQ-2.5, REQ-2.6, REQ-2.7, REQ-3.4, REQ-3.5, …), 3 Untested (REQ-4.1, REQ-4.2, REQ-4.3), which this PR does not touch.

<details><summary>Link suggestions (never applied automatically)</summary>

- "stock goes down again when the same item is added twice" catches the same code changes as the tests of **REQ-2.1** (76% overlap). Add `REQ-2.1` to its name if it proves that promise.
- "stock goes down again when the same item is added twice" catches the same code changes as the tests of **REQ-2.2** (48% overlap). Add `REQ-2.2` to its name if it proves that promise.
- "a large order ships free" catches the same code changes as the tests of **REQ-2.4** (91% overlap). Add `REQ-2.4` to its name if it proves that promise.
- "a large order ships free" catches the same code changes as the tests of **REQ-2.1** (66% overlap). Add `REQ-2.1` to its name if it proves that promise.
- "the account unlocks once the lock period is over" catches the same code changes as the tests of **REQ-1.4** (29% overlap). Add `REQ-1.4` to its name if it proves that promise.
- "a 7 character password cannot be registered" catches the same code changes as the tests of **REQ-1.5** (43% overlap). Add `REQ-1.5` to its name if it proves that promise.
- "search ignores upper and lower case" catches the same code changes as the tests of **REQ-3.2** (84% overlap). Add `REQ-3.2` to its name if it proves that promise.
- "search ignores upper and lower case" catches the same code changes as the tests of **REQ-3.4** (45% overlap). Add `REQ-3.4` to its name if it proves that promise.
- "an 81 character title cannot be saved" catches the same code changes as the tests of **REQ-3.1** (45% overlap). Add `REQ-3.1` to its name if it proves that promise.

</details>

<details><summary>All 23 promises</summary>

| ID | Promise | Status | Evidence |
|---|---|---|---|
| REQ-1.1 | Return a session token (when a user signs in with the right password) | 🟢 Verified | 1 test passes; its tests caught 16 of the 35 mutants they ran |
| REQ-1.2 | Lock the account (when a user fails to sign in 5 times in a row) | 🟡 Weak | code behind it changed and 1 of 10 mutants on the changed lines survived (stale evidence) (src/login.ts:65) |
| REQ-1.3 | Refuse with status 423 and the message "Account locked" (when a locke… | 🟡 Weak | code behind it changed and 1 of 10 mutants on the changed lines survived (stale evidence) (src/login.ts:65) |
| REQ-1.4 | Keep it locked for 15 minutes (when an account is locked) | 🟡 Weak | code behind it changed and 1 of 10 mutants on the changed lines survived (stale evidence) (src/login.ts:65) |
| REQ-1.5 | Reject the password (when a user registers with a password shorter th… | 🟡 Weak | mutant at src/login.ts:77 survived: password.length < MIN_PASSWORD_LENGTH → password.length <= MIN_PASSWORD_LENGTH |
| REQ-1.6 | Reset the count of failed attempts to 0 (when a user signs in success… | 🟡 Weak | "REQ-1.6 a successful sign-in resets the failed attempts" only trivial assertions (compares a constant with a constant) (test/login.test.ts… |
| REQ-2.1 | Reduce the stock by the quantity added (when a user adds an item to t… | 🟢 Verified | 1 test passes; its tests caught 18 of the 20 mutants they ran |
| REQ-2.2 | Refuse with the message "Not enough stock" (when a user adds more of … | 🟢 Verified | 1 test passes; its tests caught 16 of the 21 mutants they ran |
| REQ-2.3 | Show a total equal to the sum of price times quantty (when the cart i… | 🟢 Verified | 1 test passes; its tests caught 14 of the 22 mutants they ran |
| REQ-2.4 | Charge no shipping (when a cart holds more than 10 items) | 🟢 Verified | 1 test passes; its tests caught 17 of the 26 mutants they ran |
| REQ-2.5 | Put its quantity back in stock (when a user removes an item from the … | 🟡 Weak | "REQ-2.5 removing an item puts its quantity back in stock" has no assertions (test/cart.test.ts:40) |
| REQ-2.6 | Email a confirmation that states the amount due (when a user checks o… | 🟡 Weak | "REQ-2.6 checking out emails a confirmation with the amount due" only checks that a mock was called, never what it was called with or what … |
| REQ-2.7 | Take 10% off the cart total (when a user enters the code "STUDENT10") | 🟡 Weak | its tests ran 22 mutants and caught none of them (for example rate === undefined → true at src/cart.ts:82 survived) |
| REQ-3.1 | Reject the note (when a user creates a note with a title longer than … | 🟢 Verified | 1 test passes; its tests caught 5 of the 18 mutants they ran |
| REQ-3.2 | Return every note whose title contains the query, ignoring case (when… | 🟢 Verified | 1 test passes; its tests caught 5 of the 21 mutants they ran |
| REQ-3.3 | Include archived notes in the results (when a user searches) | 🟢 Verified | 1 test passes; its tests caught 14 of the 30 mutants they ran |
| REQ-3.4 | Remove it so it can no longer be opened (when a user deletes a note) | 🟡 Weak | "REQ-3.4 a deleted note can no longer be opened" can never fail: every assertion sits in a try whose catch swallows the failure (test/notes… |
| REQ-3.5 | Produce Markdown with the note title as the first heading (when a use… | 🟡 Weak | "REQ-3.5 exports a note as Markdown with its title as the first heading" only trivial assertions (snapshot of an empty value) (test/notes.t… |
| REQ-3.6 | List it before every unpinned note (when a user pins a note) | 🟢 Verified | 1 test passes; its tests caught 5 of the 5 mutants they ran |
| REQ-3.7 | Reject the note (when a user saves a note body longer than 10000 char… | 🟡 Weak | "REQ-3.7 a note body longer than 10000 characters is rejected" is skipped, so it proves nothing (test/notes.test.ts:63) |
| REQ-4.1 | Create a read-only link (when a user shares a note) | ⚪ Untested | no linked test |
| REQ-4.2 | Show "Link expired" (when a shared link is opened more than 7 days af… | ⚪ Untested | no linked test |
| REQ-4.3 | Stop serving the note through it (when the owner revokes a link) | ⚪ Untested | no linked test |

</details>

<sub>TraceLoop 0.1.0 · mutation evidence: 132 of 190 mutants caught (71%) · deterministic checks decide, AI only explains</sub>
