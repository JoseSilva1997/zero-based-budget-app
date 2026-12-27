# A browser preview for UI work: key decisions

**Related:** [README, "Browser preview"](../../README.md#browser-preview). Code: `scripts/preview.cjs` and `scripts/preview/`.

## Run the real IPC handlers, not a fake `window.api`

- **Context:** The Engineer wanted to iterate on UI panels by picking elements in a browser. The renderer needs `window.api`, which only exists inside Electron.
- **Decision:** A windowless Electron process collects the app's own IPC handlers and serves them over HTTP. The real preload runs in the page on a small stand-in for `electron`.
- **Alternatives:** A hand-written fake `window.api` with canned data, as several tests use.
- **Why:** The API has about 80 methods and a fake would drift from it. This way edits made in the page behave as they do in the app.
- **Decided by:** Coding Agent.

## A new sample database at every start

- **Context:** The preview must never open real data, and designs need the same states to look at each time.
- **Decision:** `userData` is `.preview/data`, deleted and reseeded at each start with an invented budget.
- **Alternatives:** The dev app's own data folder, or a sample that persists.
- **Why:** The dev folder may hold a copy of real figures. A fresh sample is predictable, and needs no migration when the schema changes.
- **Decided by:** Coding Agent.

**Later (2026-12-27):** the owner asked to test on real imports. `npm run preview:mine` starts from a read-only snapshot of the dev app's database instead. The sample stays the default, and nothing is ever written back.

## Answer only its own page

- **Context:** The IPC handlers can now be reached over HTTP, so any website open in the same browser could try to call them.
- **Decision:** It listens on 127.0.0.1, refuses a foreign Host or Origin, and takes only JSON. Channels that open native windows, take file paths or use the network are blocked.
- **Alternatives:** Relying on it being local.
- **Why:** A local port is not private from the pages a browser has open.
- **Decided by:** Coding Agent.

## Keep esbuild, and reload

- **Context:** Impeccable's live mode is built around servers with hot module replacement, such as Vite.
- **Decision:** Reuse the esbuild watch build. Stylesheets swap in place; a `.jsx` save reloads the page and puts the screen, panel and scroll position back.
- **Alternatives:** Adding Vite for the preview only.
- **Why:** A second bundler could render differently from what ships. Live mode was tried through pick, generate, cycle and discard, and resumes after the reload. The cost is that other React state, such as a half-typed field, is lost.
- **Decided by:** Coding Agent.
