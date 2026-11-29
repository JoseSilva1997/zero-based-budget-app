# Bank connection redirect

**Related:** [bank connection](../features/bank-connection_feature.md)

## A static https page forwards to a loopback listener

**Context.** Enable Banking rejected `http://localhost:53682/callback` with "unsupported scheme". A desktop app has no domain and the project has no server.

**Decision.** Register `https://josesilva1997.github.io/zero-based-budget-app/callback/`, a static GitHub Pages page whose script forwards the browser to `http://localhost:53682/callback` with the same query. The app listens there for one request.

**Alternatives.**
- A custom scheme such as `housebudget://`: most likely refused the same way, and needs OS registration per platform.
- The user pastes the browser's address-bar URL into the app: works with any https page, but is clumsy and error-prone.
- A hosted server: costs money and breaks the "no cloud" promise.

**Why.** It needs no server and no domain, keeps the code inside the user's browser and machine, and is the usual desktop pattern with one hop added for the https rule.

**Decided by.** The Engineer, with the Coding Agent.

## Pages publishes `site/` only, from a workflow

**Context.** Pages can serve the repo root or `/docs` from a branch, which would publish the docs and source as a website.

**Decision.** `.github/workflows/pages.yml` deploys only `site/`. Changes under `site/` are ignored by the release and staging workflows.

**Alternatives.** A `gh-pages` branch, or serving `/docs`.

**Why.** Least published, and no extra long-lived branch to keep in step with the `staging`/`main` rules.

**Decided by.** Coding Agent.

## The listener keeps waiting after a bad request

**Context.** Any program or web page can send a request to a local port.

**Decision.** Only a request with the exact `state` the app generated ends the wait. Wrong state, other paths, other methods and foreign Host headers get a 400 or 404 and are ignored. Even a forged "denied" cannot cancel a login.

**Alternatives.** Reject on the first request whatever it is.

**Why.** A stray request must not be able to cancel or hijack a real login, and the `state` compare is constant-time.

**Decided by.** Coding Agent.
