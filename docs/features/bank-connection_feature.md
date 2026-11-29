# Feature: bank connection

**Status:** the redirect plumbing only. Nothing in the app starts a bank connection yet. **Builds on:** [upload transactions](upload-transactions_feature.md), which stays the way statements are imported by hand.

## Context

The Engineer wanted transactions fetched from their own bank instead of downloaded as CSV. The service is [Enable Banking](https://enablebanking.com/), whose free restricted mode covers a private person's own accounts. Its login flow ends with the bank sending the browser to a redirect URL, and Enable Banking accepts only https ones. A desktop app has no domain, so the redirect needed a way back into the app without a server.

## What it does

Nothing visible yet. It is the part that returns the bank's answer to the app: after the user approves access at their bank, the browser lands on a page that hands the result to the running app, which receives an authorisation code.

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

- `main/bankCallback.ts`: the listener, `newState`, and the constants (`LOOPBACK_PORT`, `REDIRECT_URL`).
- `site/callback/index.html` and `.github/workflows/pages.yml`: the relay and how it is published.
- `tests/bank-callback-electron.cjs`.
- [PRIVACY.md](../../PRIVACY.md) and [TERMS.md](../../TERMS.md): what is registered as the application's policy links.

## Limits and what's parked

- Nothing calls the listener yet: no signed requests to Enable Banking, no session, no token or key storage, no UI.
- The port is fixed. If another program holds it, the connection fails with a message naming the port.
- The registered redirect, the page's target port and `LOOPBACK_PORT` must agree; a test checks the last two.

## Changes

- 2026-11-29: the Pages relay and the loopback listener ([decisions](../key-decisions/2026-11-29-bank-callback_decisions.md)).

## Changelog

| Date | Change |
|---|---|
| 2026-11-29 | Privacy and terms files, the Pages callback page, the loopback listener with its test. |
