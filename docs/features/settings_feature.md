# Feature: settings

**Decisions:** [settings hub](../key-decisions/2026-12-01-settings-hub_decisions.md) · **Parts with their own docs:** [categories](categories_feature.md), [bank connection](bank-connection_feature.md)

## Context

Settings used to be one long page: General, Appearance, Household members, Funding accounts, Categories, Data & backup, Bank connection, Shortcuts and Updates, stacked one under the other, with the app version at the foot. As sections were added the page grew past several screens, and finding one setting meant scrolling past all the others. The Engineer asked for Settings to open on a list of its categories instead, with each category on its own page and an arrow back to the list.

## What it does

- **Settings opens on a hub**: one card listing the categories, each a row with an icon, its name and a one-line summary. The hub shows no setting controls.
- **Clicking a category** opens its page: a back arrow beside the category's title (which sits where the hub's "Settings" title was), its summary, then only that category's settings.
- **The back arrow** returns to the hub, with keyboard focus back on the row you left.
- **Going to Settings** from the sidebar or the menu (Go → Settings, Ctrl+4) always opens the hub, even from a category page.

| Category | What is on its page |
|---|---|
| General | Currency symbol ($, £ or €); Updates; the app version line |
| Appearance | Theme |
| Household | Household members; Funding accounts |
| Categories | Archive and merge categories, folded by group or all at once (see [categories](categories_feature.md)) |
| Data & backup | Manual backup, automatic backups, cloud backup folder, restore, data folder |
| Bank connection | BankSync key and account links (see [bank connection](bank-connection_feature.md)). Listed only when the app offers it. |
| Shortcuts | Menu shortcuts and in-app keys |

Every setting behaves as it did on the long page; only where it sits changed. Dialogs opened from a category page (restore, remove member, remove account, merge) work the same way.

## How it works

```mermaid
stateDiagram-v2
    [*] --> Hub: sidebar / menu "Settings"
    Hub --> Category: click a row
    Category --> Hub: "Back to Settings" (focus returns to the row)
    Category --> Hub: sidebar / menu "Settings" (remount)
```

- `SettingsScreen` holds one piece of state, `open`: `null` is the hub, otherwise the id of the open category. The list of categories is `SETTINGS_CATEGORIES` in `renderer/Settings.jsx` (id, name, icon, summary, and an optional `when` test; Bank connection's is `can("bankSyncStatus")`).
- Each row is a real `<button>`, and the back arrow is a button named "Back to Settings". When a category opens, focus moves to the back arrow; when it closes, focus goes back to the category's row. After a mouse click that focus is set with `focusVisible: false`, so only keyboard users see the focus ring (a click has a click count above 0; Enter and Space leave it at 0).
- The currency symbols are `$`, `£` and `€`: `CURRENCIES` in `renderer/Settings.jsx` and `CURRENCY_SYMBOLS` in `database/repositories/meta.ts`. `readCurrency` (used by `loadBootstrap`) reads anything else stored, such as a ¥, ₹, C$ or A$ picked before those were retired, as `$`, and leaves the row until the next pick overwrites it. `settings:update` refuses a symbol outside the three before writing anything.
- `main.jsx` keys `SettingsScreen` by a counter that goes up on every trip to Settings, so the screen remounts and starts on the hub even when Settings is already the open tab.
- `BankConnectionSection` draws no heading of its own: its category page's title already says "Bank connection". (It used to draw one, which a `.settings-bank` CSS rule hid; both went on 2026-12-01.)
- The funding accounts' type and owner selects (`select.account-select`) keep their narrow chevron gutter under the mouse too, so hovering one no longer shifts its value. The fix is in controls.css (the 26px gutter of `select.btn` is set at rest only), so it holds for every select.

## Where the code lives

| Area | Files |
|---|---|
| Hub, category pages, every setting | `renderer/Settings.jsx` |
| Bank connection section | `renderer/BankConnection.jsx` |
| Updates section | `renderer/UpdateBanner.jsx` (`UpdateSettings`) |
| Styles | `renderer/styles/settings.css` |
| Remount on navigation | `renderer/main.jsx` |
| Shortcuts icon | `renderer/ui/icons.jsx` (`keyboard`) |
| Tests | `tests/settings-hub-electron.cjs` (the screen, plus the whole app shell for the sidebar and menu), `tests/settings-categories-electron.cjs` |

## Limits and what's parked

- No search across settings. With seven categories the hub is short enough to scan.
- The open category is not remembered across app restarts or tab switches; Settings always starts on the hub.
- Categories are fixed in code; a new section needs a row in `SETTINGS_CATEGORIES` and a case in the page switch.

## Changes

- Settings opens on a hub of categories, each with its own page ([decisions](../key-decisions/2026-12-01-settings-hub_decisions.md)).

## Changelog

| Date | PR | Change |
|---|---|---|
| 2026-12-01 | staging | Feature doc introduced. Settings opens on a hub of categories; each category has its own page with a back arrow. |
| 2026-12-01 | staging | The currency symbol is one of $, £ or € only; ¥, ₹, C$ and A$ are gone. A stored retired symbol shows and works as $, and `settings:update` refuses any other symbol. |
| 2026-12-01 | staging | The Categories page folds each group under its heading, with Collapse all / Expand all at the top. |
| 2026-12-01 | staging | The bank connection page's own heading is gone rather than hidden by CSS; the funding-account selects keep their padding on hover. |
