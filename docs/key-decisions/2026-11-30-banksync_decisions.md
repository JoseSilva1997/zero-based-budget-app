# Fetch transactions through BankSync

**Related:** [bank connection](../features/bank-connection_feature.md), [upload transactions](../features/upload-transactions_feature.md)

## BankSync, not Enable Banking

**Context.** The banks are in the UK. Enable Banking was registered and built against first (commits fbabd5f and before), then found not to cover the UK: its markets list has no UK, and its activation flow offers no UK banks. All of it was reverted (84460ec).

**Decision.** Use BankSync. The bank is connected in BankSync (UK banks through Salt Edge); this app reads with an API key.

**Alternatives.** Other UK aggregators were not researched; several serve businesses only.

**Why.** It covers Lloyds, and a key-only read API needs no login flow, redirect page or listener in the app.

**Decided by.** The Engineer.

## Checked against a real response before mapping

**Context.** BankSync's docs give no example transaction and do not say which way `amount` is signed.

**Decision.** A probe read the Engineer's real account and printed only field names, types, signs and formats. It showed `amount` negative for money out and equal to `creditAmount - debitAmount`, dates as YYYY-MM-DD, amounts with 0 to 2 decimals, and `merchantName` on most rows. The mapper follows that, and the test uses the same shapes with invented values.

**Why.** The Enable Banking work was built from docs alone and did not survive contact with the real service.

**Decided by.** Coding Agent.

## The key lives in the OS keychain, not the database

**Context.** Backups copy the SQLite file, and the cloud backup folder copies the backups.

**Decision.** The key, the account list and the links go in `bank-connection.bin` under userData, encrypted with Electron's `safeStorage`. With no keychain nothing is saved. The key never goes back to the renderer.

**Alternatives.** A table in the database (leaves the machine with every backup); a plain file.

**Why.** The key reads every transaction on the account.

**Decided by.** Coding Agent.

## Fetched rows enter as a file in the upload batch

**Context.** The review, duplicate checks and classifier all work on import rows read from a statement file.

**Decision.** Map each transaction to the same `ParsedRow` a preset produces and store it with `addSyncedRows`, as a file named "Bank, YYYY-MM". The account's bank need not be set up.

**Alternatives.** A separate review for bank rows; automatic import without review.

**Why.** One review and one fingerprint scheme, and a fetch can be removed like any file.

**Decided by.** Coding Agent.

## A month fetches the month before and itself

**Context.** A month takes entries dated in the month before.

**Decision.** From the first of the previous month to the month's end, never past today.

**Why.** It matches what a statement for the month would hold; rows outside the month already fold away in the review.

**Decided by.** Coding Agent, following the earlier decision.
