# Feature: bank connection

**Builds on:** [upload transactions](upload-transactions_feature.md), which stays the way statements are imported by hand.

## Context

The Engineer wanted transactions fetched from their own bank instead of downloaded as CSV. The banks are in the UK (Lloyds first). [BankSync](https://banksync.io/) connects UK banks through Salt Edge, an FCA-authorised account information provider, and gives a read-only REST API with a workspace API key. Enable Banking was tried first and dropped: it does not cover UK banks (see the [decisions](../key-decisions/2026-11-30-banksync_decisions.md)).

## What it does

- **Settings → Bank connection.** Paste a BankSync API key (made in BankSync under Settings, Developers, with only the `banks:read` scope). The app checks it by listing the accounts it can read, keeps it in the computer's keychain, and lists those accounts, a hairline between each. Each one's name (BankSync's "Bank Name ••1234" to begin with) is an inline field: type a name of your own and it is used wherever the app names that account, the Upload sheet's Fetch from bank tickboxes included; clear it to go back to BankSync's. Beside it, choose which of your accounts it fetches into, or "Don't fetch". **Refresh list** asks BankSync again after you connect another bank; while it waits the button shows a spinner in place of its label, at the same width, and it and every other control in the list are disabled and dimmed (with `aria-busy` on the button). Names are up to 60 characters. **Remove key** forgets everything, names included.
- **Upload transactions → Fetch from bank.** The right half of the upload box, beside the drop zone (under it below 1024px wide). It is always there when the app has a bank connection. With no bank account linked to one of yours (no key, nothing linked, only a link to an account deleted since, or a saved connection that cannot be read), it is greyed: the date and the button are off, and a line says to link one in Settings, under Bank connection; the button is described by that line for a screen reader. While the connection is read, the column is already there, greyed, so the box does not jump from one column to two. A date input sets where the fetch starts: the 1st of the month to begin with (today, for a month whose 1st is still to come), and as early as the 1st of the month before. The end is fixed and shown beside it ("to 31 Oct"): the month's last day, or today if that is sooner. A date typed outside that range turns the field's edge red, a line under it says which dates it takes, and the button waits. A tickbox per linked bank account, named by its label and all ticked whenever the sheet opens, picks which are fetched; with none ticked the button waits. Each ticked account is added to the month's upload as a file called "Bank, YYYY-MM", and a refusal for one (already fetched, nothing in the period) is shown with its label while the rest go on. They go through the same review as a statement: categories suggested, duplicates and rows outside the month flagged, nothing written until Confirm.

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
- **Window.** A month fetches from its 1st to its end, never past today; a month whose 1st is after today starts today, so the window is never inverted. "Today" is the computer's local day in both the main process and the sheet, so they agree near midnight in any time zone. The start can be moved back as far as the 1st of the month before (a month takes entries dated in it) and up to the end. The main process checks the start it is sent (`monthWindow` in `main/bank/sync.ts`): one that is not a real date, or is outside that range, is refused in plain words (as is any start after the end) and nothing is asked of BankSync. `fetchWindow` in `renderer/lib/imports.js` gives the date input the same range ([decisions](../key-decisions/2026-12-01-bank-fetch-window_decisions.md)).
- **Freshness.** A read never reaches the bank: BankSync refreshes UK banks about once a day and may answer from a cache up to six hours old.
- **Names.** A name you give a bank account is kept in the same keychain file as the links (`names`, keyed by the BankSync account key), not in the database: it describes a BankSync account, lives exactly as long as the key's account list does, and survives a refresh and a new key for every account still seen. `refresh()` and `saveKey()` re-read the file after BankSync answers and merge onto it, so a rename or link made meanwhile is kept, and a refresh whose key was removed meanwhile writes nothing. `status()` sends it as `label`, with BankSync's own as `bankLabel` ([decisions](../key-decisions/2026-12-01-bank-account-names_decisions.md)).
- **The key** lives in `userData/bank-connection.bin`, encrypted with the OS keychain, never in the SQLite file, so backups and the cloud backup folder never carry it. It never goes back to the renderer.

## Where the code lives

- `main/bank/banksync.ts`: the API client (accounts across banks, transactions with paging, errors in plain words).
- `main/bank/transactions.ts`: BankSync transactions to import rows.
- `main/bank/credentials.ts`: the keychain-encrypted file.
- `main/bank/sync.ts`: save the key, refresh, link, rename, fetch; what the tests drive with fakes.
- `main/ipc/bankSync.ts` (channels in its header), `preload/index.ts`, `renderer/BankConnection.jsx`, `BankFetch` in `renderer/Upload.jsx`, `imports.bankStatus` and `imports.fetchFromBank` in `renderer/store.jsx`.
- `database/repositories/imports.ts`: `addSyncedRows`, which shares its row insert with `addFile`.
- `Spinner` in `renderer/ui/readouts.jsx` (the Refresh list button's).
- `tests/bank-sync-electron.cjs`, `tests/bank-connection-electron.cjs` (the Settings section: rename, Refresh's busy state, the name's size, the select on hover), and the Fetch from bank section in `tests/upload-sheet-electron.cjs`.

## Limits and what's parked

- **Plan.** BankSync's API needs its Standard plan or above; on lower plans every call is refused (403), and the app says so.
- **Rate limit.** About 10 requests a minute on Standard. A fetch costs one request per page per account, and checking a key one per bank plus one.
- **Duplicates with CSV imports.** Fetched rows are fingerprinted from BankSync's wording, which can differ from the bank's CSV. A transaction already imported from a statement can show again; the review's duplicate check against existing entries still applies. Pick one source per month.
- **History.** UK connections start with about 60 days of transactions before the bank was connected in BankSync.
- **No background fetching** and no balances.
- Needs a keychain (on Linux a secret service). Without one nothing is saved.

## Changes

- 2026-11-30: BankSync key, account links, and Fetch from bank ([decisions](../key-decisions/2026-11-30-banksync_decisions.md)).
- 2026-12-01: Fetch from bank takes a start date and which accounts to fetch ([decisions](../key-decisions/2026-12-01-bank-fetch-window_decisions.md)).
- 2026-12-01: Fetch from bank is the upload box's right column, greyed when nothing is linked ([decisions](../key-decisions/2026-12-01-upload-two-columns_decisions.md)).
- 2026-12-01: Bank accounts can be renamed; the list is steadier ([decisions](../key-decisions/2026-12-01-bank-account-names_decisions.md)).

## Changelog

| Date | Change |
|---|---|
| 2026-11-30 | The feature: BankSync client, keychain store, Settings section, Fetch from bank in the upload, `addSyncedRows`. |
| 2026-12-01 | Fetch from bank has a start date (the month's 1st by default, back to the 1st of the month before) and a tickbox per linked bank account. A fetch with no start now begins on the month's 1st instead of the 1st of the month before (or today, for a month not started yet); the main process refuses a start outside the range. Today is the local day, not UTC's. |
| 2026-12-01 | Fetch from bank is the right column of the upload box, beside the drop zone. It is shown, greyed with a line saying where to link one, when no bank account is linked, instead of hidden. |
| 2026-12-01 | Bank accounts can be renamed in Settings (`bank-sync:rename`; the name is kept with the links in the keychain file and is the label everywhere). Refresh list shows a spinner and keeps its width while it waits; the whole list is disabled (dimmed) while any write is out. A refresh or new key no longer overwrites a rename or link made while BankSync was answering. Names are capped at 60 characters. The name is set at 13px, rows are split by a Ghost Rule hairline, and the account select no longer grows wider on hover (`select.btn:hover` restated the 26px chevron gutter over narrower ones; controls.css now sets it at rest only, which also steadies Household's and History's selects; the bank select has its own `.bank-link-select`, with the full gutter and a common minimum width). The section no longer draws its own heading; the Settings page titles it, and the CSS rule that hid the old heading is gone. |
