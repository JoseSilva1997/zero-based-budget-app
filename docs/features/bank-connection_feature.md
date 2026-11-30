# Feature: bank connection

**Builds on:** [upload transactions](upload-transactions_feature.md), which stays the way statements are imported by hand.

## Context

The Engineer wanted transactions fetched from their own bank instead of downloaded as CSV. The banks are in the UK (Lloyds first). [BankSync](https://banksync.io/) connects UK banks through Salt Edge, an FCA-authorised account information provider, and gives a read-only REST API with a workspace API key. Enable Banking was tried first and dropped: it does not cover UK banks (see the [decisions](../key-decisions/2026-11-30-banksync_decisions.md)).

## What it does

- **Settings → Bank connection.** Paste a BankSync API key (made in BankSync under Settings, Developers, with only the `banks:read` scope). The app checks it by listing the accounts it can read, keeps it in the computer's keychain, and lists those accounts. For each one, choose which of your accounts it fetches into, or "Don't fetch". **Refresh list** asks BankSync again after you connect another bank; **Remove key** forgets everything.
- **Upload transactions → Fetch from bank.** Appears under the drop zone when at least one linked account is in the upload. It fetches each linked account's transactions for the month and the month before, and adds them to the month's upload as a file called "Bank, YYYY-MM". They go through the same review as a statement: categories suggested, duplicates and rows outside the month flagged, nothing written until Confirm.

The bank itself is connected, and its consent renewed (about every 90 days for UK banks), in BankSync, not here.

## How it works

```mermaid
sequenceDiagram
    participant S as Settings
    participant M as Main process
    participant K as Keychain file
    participant B as BankSync API
    S->>M: bank-sync:saveKey(bsk_...)
    M->>B: GET /banks, GET /banks/{b}/accounts (X-API-Key)
    B-->>M: accounts
    M->>K: key + accounts + links, encrypted (safeStorage)
    Note over S,M: later, in an upload
    S->>M: bank-sync:fetch(month, account)
    M->>K: read key and link
    M->>B: GET /banks/{b}/accounts/{a}/transactions?from&to (cursor pages)
    B-->>M: transactions
    M->>M: toParsedRows -> addSyncedRows (pending batch)
    M-->>S: file added; the review reads it like a statement
```

- **Amounts.** BankSync's `amount` is signed, money out negative (it equals `creditAmount - debitAmount`), and is a JSON number with 0 to 2 decimals. It becomes positive pence and a direction by rounding, never kept as a float.
- **Names and categories.** `merchantName` names the row where BankSync has one, else `description`. The raw descriptor is always `description`. `providerCategory` (else `category`) feeds the classifier as the bank's category.
- **Pending** transactions are kept and marked not completed, like Revolut's.
- **Window.** A month fetches from the first of the month before (a month takes entries dated in it) to its end, never past today.
- **Freshness.** A read never reaches the bank: BankSync refreshes UK banks about once a day and may answer from a cache up to six hours old.
- **The key** lives in `userData/bank-connection.bin`, encrypted with the OS keychain, never in the SQLite file, so backups and the cloud backup folder never carry it. It never goes back to the renderer.

## Where the code lives

- `main/bank/banksync.ts`: the API client (accounts across banks, transactions with paging, errors in plain words).
- `main/bank/transactions.ts`: BankSync transactions to import rows.
- `main/bank/credentials.ts`: the keychain-encrypted file.
- `main/bank/sync.ts`: save the key, refresh, link, fetch; what the tests drive with fakes.
- `main/ipc/bankSync.ts` (channels in its header), `preload/index.ts`, `renderer/BankConnection.jsx`, the button in `renderer/Upload.jsx`, `imports.bankStatus` and `imports.fetchFromBank` in `renderer/store.jsx`.
- `database/repositories/imports.ts`: `addSyncedRows`, which shares its row insert with `addFile`.
- `tests/bank-sync-electron.cjs`.

## Limits and what's parked

- **Plan.** BankSync's API needs its Standard plan or above; on lower plans every call is refused (403), and the app says so.
- **Rate limit.** About 10 requests a minute on Standard. A fetch costs one request per page per account, and checking a key one per bank plus one.
- **Duplicates with CSV imports.** Fetched rows are fingerprinted from BankSync's wording, which can differ from the bank's CSV. A transaction already imported from a statement can show again; the review's duplicate check against existing entries still applies. Pick one source per month.
- **History.** UK connections start with about 60 days of transactions before the bank was connected in BankSync.
- **No background fetching** and no balances.
- Needs a keychain (on Linux a secret service). Without one nothing is saved.

## Changes

- 2026-11-30: BankSync key, account links, and Fetch from bank ([decisions](../key-decisions/2026-11-30-banksync_decisions.md)).

## Changelog

| Date | Change |
|---|---|
| 2026-11-30 | The feature: BankSync client, keychain store, Settings section, Fetch from bank in the upload, `addSyncedRows`. |
