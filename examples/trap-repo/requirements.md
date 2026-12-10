# Campus Notes requirements

Campus Notes lets students sign in, buy stationery from the campus store and keep
notes. This repo is TraceLoop's trap repo: some tests below are deliberately weak.
The right answer for every trap is in labels.yml, written before TraceLoop's
detectors existed.

## REQ-1 Sign in and account lockout
Why: stop password guessing without locking out real students for long.

- REQ-1.1 WHEN a user signs in with the right password, THE SYSTEM SHALL return a session token.
- REQ-1.2 WHEN a user fails to sign in 5 times in a row, THE SYSTEM SHALL lock the account.
- REQ-1.3 WHEN a locked account tries to sign in, THE SYSTEM SHALL refuse with status 423 and the message "Account locked".
- REQ-1.4 WHEN an account is locked, THE SYSTEM SHALL keep it locked for 15 minutes.
- REQ-1.5 WHEN a user registers with a password shorter than 8 characters, THE SYSTEM SHALL reject the password.
- REQ-1.6 WHEN a user signs in successfully, THE SYSTEM SHALL reset the count of failed attempts to 0.

## REQ-2 Cart and stock
Why: students must never buy stock the store does not have.

- REQ-2.1 WHEN a user adds an item to the cart, THE SYSTEM SHALL reduce the stock by the quantity added.
- REQ-2.2 WHEN a user adds more of an item than is in stock, THE SYSTEM SHALL refuse with the message "Not enough stock".
- REQ-2.3 WHEN the cart is shown, THE SYSTEM SHALL show a total equal to the sum of price times quantty.
- REQ-2.4 WHEN a cart holds more than 10 items, THE SYSTEM SHALL charge no shipping.
- REQ-2.5 WHEN a user removes an item from the cart, THE SYSTEM SHALL put its quantity back in stock.
- REQ-2.6 WHEN a user checks out, THE SYSTEM SHALL email a confirmation that states the amount due.
- REQ-2.7 WHEN a user enters the code "STUDENT10", THE SYSTEM SHALL take 10% off the cart total.

## REQ-3 Notes
Why: notes are the reason students open the app.

- REQ-3.1 WHEN a user creates a note with a title longer than 80 characters, THE SYSTEM SHALL reject the note.
- REQ-3.2 WHEN a user searches, THE SYSTEM SHALL return every note whose title contains the query, ignoring case.
- REQ-3.3 WHEN a user searches, THE SYSTEM SHALL include archived notes in the results.
- REQ-3.4 WHEN a user deletes a note, THE SYSTEM SHALL remove it so it can no longer be opened.
- REQ-3.5 WHEN a user exports a note, THE SYSTEM SHALL produce Markdown with the note title as the first heading.
- REQ-3.6 WHEN a user pins a note, THE SYSTEM SHALL list it before every unpinned note.
- REQ-3.7 WHEN a user saves a note body longer than 10000 characters, THE SYSTEM SHALL reject the note.

## REQ-4 Sharing
Why: study groups share notes. Not built yet, so these promises have no tests.

- REQ-4.1 WHEN a user shares a note, THE SYSTEM SHALL create a read-only link.
- REQ-4.2 WHEN a shared link is opened more than 7 days after it was made, THE SYSTEM SHALL show "Link expired".
- REQ-4.3 WHEN the owner revokes a link, THE SYSTEM SHALL stop serving the note through it.
