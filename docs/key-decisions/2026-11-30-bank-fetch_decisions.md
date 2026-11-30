# Fetching transactions from the bank

**Related:** [bank connection](../features/bank-connection_feature.md), [the redirect decisions](2026-11-29-bank-callback_decisions.md)

## The key lives in the OS keychain, not the database

**Context.** The application's private key signs every API request. Backups copy the SQLite file, and the cloud backup folder copies the backups.

**Decision.** The key, application id, session and account links go in `bank-connection.bin` under userData, encrypted with Electron's `safeStorage`. With no keychain available nothing is saved.

**Alternatives.** A table in the database (leaves the machine with every backup); a plain file (readable by anything on the machine); asking for the key on every use.

**Why.** It keeps the key out of backups and the repo, and the person pastes it once.

**Decided by.** Coding Agent.

## Fetched rows enter as a file in the upload batch

**Context.** The review, duplicate checks and classifier all work on import rows read from a statement file.

**Decision.** Map each transaction to the same `ParsedRow` a preset produces and store it with `addSyncedRows`, as a file named "Bank, YYYY-MM". The account's bank need not be set up.

**Alternatives.** Build a CSV from the API data and feed it to a preset (a fake format to maintain); a separate review for bank rows (two reviews to keep in step).

**Why.** One review, one fingerprint scheme, and a fetch can be removed like any file.

**Decided by.** Coding Agent.

## A month fetches the month before and itself

**Context.** A month takes entries dated in the month before ([upload transactions](../features/upload-transactions_feature.md)).

**Decision.** The window runs from the first of the previous month to the month's end, never later than today.

**Why.** It matches what a statement for the month would hold, and rows outside the month already fold away in the review.

**Decided by.** Coding Agent, following the earlier decision.

## Only Enable Banking's own pages are opened

**Context.** The login address comes from an API response and is opened in the person's browser.

**Decision.** Only an https address on enablebanking.com or a subdomain is opened; anything else stops the connection.

**Why.** A bad response cannot send the person to another site.

**Decided by.** Coding Agent.
