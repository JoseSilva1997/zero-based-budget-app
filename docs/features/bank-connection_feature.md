# Feature: bank connection

**Status:** working end to end: connect in Settings, fetch in an upload. **Builds on:** [upload transactions](upload-transactions_feature.md), which stays the way statements are imported by hand.

## Context

The Engineer wanted transactions fetched from their own bank instead of downloaded as CSV. The service is [Enable Banking](https://enablebanking.com/), whose free restricted mode covers a private person's own accounts. Its login flow ends with the bank sending the browser to a redirect URL, and Enable Banking accepts only https ones. A desktop app has no domain, so the redirect needed a way back into the app without a server.

## What it does

- **Settings → Bank connection.** Shows the redirect URL to register at Enable Banking (with a Copy button), takes the application id and private key, and keeps them in the computer's keychain. Then: pick a country and bank, **Connect…**, finish the login in the browser, and say which of your accounts each bank account is. **Disconnect** closes the bank session; **Forget** also removes the key.
- **Upload transactions → Fetch from bank.** Appears under the drop zone when a connection is live and linked. It fetches each linked account's transactions for the month and the month before, and adds them to the month's upload as a file called "Bank, YYYY-MM". They go through the same review as a statement.

## How it works

```mermaid
sequenceDiagram
    participant App as House Budget
    participant B as Browser
    participant Bank as Bank via Enable Banking
    participant P as GitHub Pages /callback/
    App->>App: newState(), listen on 127.0.0.1:53682
    App->>B: open the bank's login URL
    B->>Bank: user approves access
    Bank->>P: https redirect with ?code=…&state=…
    P->>B: script forwards to http://localhost:53682/callback + same query
    B->>App: GET /callback?code=…&state=…
    App->>App: check state, take the code, stop listening
    App->>B: "You can close this tab"
```

- The Pages page (`site/callback/index.html`) has a fixed target and stores and sends nothing. If the app isn't listening, it tells the user to start again from the app.
- `waitForBankCallback` (main/bankCallback.ts) takes the first request with the right `state` and then closes. Anything else gets a 400 or 404 and the wait goes on, so a stray request cannot cancel a login. It also rejects any Host that isn't the loopback address (DNS rebinding). It times out after ten minutes and can be cancelled with an `AbortSignal`.
- The listener binds to `127.0.0.1` only. `localhost` in the page's URL resolves to it; browsers fall back from `::1` when it refuses.

## Where the code lives

- `main/bankCallback.ts`: the loopback listener, `newState`, the constants (`LOOPBACK_PORT`, `REDIRECT_URL`).
- `main/bank/enableBanking.ts`: RS256 JWT signing and the API client (banks, auth, sessions, transactions with paging).
- `main/bank/transactions.ts`: bank transactions to import rows.
- `main/bank/credentials.ts`: the keychain-encrypted file.
- `main/bank/sync.ts`: connect, link, fetch; the part tests drive with fakes.
- `main/ipc/bankSync.ts` (channels listed in its header), `preload/index.ts`, `renderer/BankConnection.jsx`, and the button in `renderer/Upload.jsx`.
- `database/repositories/imports.ts`: `addSyncedRows`, which shares its row insert with `addFile`.
- `site/callback/index.html` and `.github/workflows/pages.yml`: the https relay.
- Tests: `tests/bank-callback-electron.cjs`, `tests/bank-sync-electron.cjs`.
- [PRIVACY.md](../../PRIVACY.md) and [TERMS.md](../../TERMS.md): registered as the application's policy links.

## Limits and what's parked

- Needs a keychain (on Linux a secret service). Without one nothing is saved.
- Consent is asked for 90 days, or 10 if the bank refuses that. After it ends, connect again; there is no renewal prompt yet.
- Fetched rows are fingerprinted from the bank's own wording, which differs from a CSV's. A transaction already imported from a statement can come again as a possible duplicate; the review's duplicate check against typed entries still applies.
- No automatic or background fetching, and no balances.
- The port is fixed. If another program holds it, connecting fails with a message naming the port.
- The registered redirect, the page's target port and `LOOPBACK_PORT` must agree; a test checks the last two.
- Written from Enable Banking's public docs and tested against fakes. The first real login can show differences (field names a bank leaves out, consent limits).

## Changes

- 2026-11-29: the Pages relay and the loopback listener ([decisions](../key-decisions/2026-11-29-bank-callback_decisions.md)).
- 2026-11-30: connect, link and fetch ([decisions](../key-decisions/2026-11-30-bank-fetch_decisions.md)).

## Changelog

| Date | Change |
|---|---|
| 2026-11-29 | Privacy and terms files, the Pages callback page, the loopback listener with its test. |
| 2026-11-30 | Signed API client, keychain store, Settings section, Fetch from bank in the upload, `addSyncedRows`. |
