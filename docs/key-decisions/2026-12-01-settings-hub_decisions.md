# 2026-12-01 key decisions: Settings opens on a hub of categories

**Related:** [settings](../features/settings_feature.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

Settings was one long page of every section. The Engineer asked for it to open on a list of categories, show a category's settings when one is clicked, and offer an arrow back to the list.

## 1. Seven categories, grouped by what a person comes to change

- **Context:** the long page had nine headed sections, some very small (Appearance holds one control; Updates one line) and two that are about the same thing (Household members and Funding accounts are both "who and which accounts").
- **Decision:** seven categories, in this order: **General** (currency symbol, Updates, the version line), **Appearance** (theme), **Household** (members and funding accounts), **Categories**, **Data & backup**, **Bank connection** (only when the app offers it), **Shortcuts**.
- **Alternatives:** one category per old section (nine rows, two of them a single line each); a separate About or Updates category for the version and the update check.
- **Why:** Updates and the version line are both "about this install", which General already is, and they are too small to be worth a click of their own. Members and accounts are edited together (an account's owner is a member), so they share a page. The order keeps the long page's order, so nothing moves relative to anything else.
- **Decided by:** Engineer agreed the grouping and order; Coding Agent proposed it.

## 2. A hub page and one page per category, not tabs or a side list

- **Context:** the request was "options first, then a category's settings, with an arrow back".
- **Decision:** the hub is one card of full-width rows (icon tile, name, one-line summary, chevron). A category replaces the hub with its own page: a back arrow beside the title, then only its settings. The back arrow's accessible name is "Back to Settings". The title stays at the height of the hub's "Settings" title, so the page does not jump.
- **Alternatives:** a two-pane layout with the category list on the left; tabs across the top; collapsible sections on the existing page.
- **Why:** it is what was asked for, and it fits the app's single main column. A second list beside the sidebar would put two navigation columns side by side. Collapsing sections is a separate, parked request.
- **Decided by:** Engineer.

## 3. Settings from the sidebar or menu always starts on the hub

- **Context:** with a category open, pressing Settings in the sidebar (or Ctrl+4) would otherwise do nothing, since the tab is already Settings.
- **Decision:** `main.jsx` keys `SettingsScreen` by a counter that goes up on every trip to Settings, so the screen remounts on the hub.
- **Alternatives:** remember the open category while switching tabs; lift `open` into `main.jsx`.
- **Why:** the Engineer asked for Settings to open on the hub. A key remount is two lines in `main.jsx` and keeps the category state inside the screen that owns it.
- **Decided by:** Coding Agent.

## 4. Focus follows the page

- **Context:** replacing the page content under the keyboard focus would drop a keyboard user at the top of the document.
- **Decision:** opening a category focuses the back arrow; going back focuses the row of the category just left. After a mouse click the focus is set with `focusVisible: false`, so the ring shows only for keyboard users.
- **Alternatives:** focus the category's title; leave focus where the browser puts it.
- **Why:** the back arrow is the first control on the page, so Tab carries on into the settings from there, and returning to the same row lets someone step through categories one after another. The clicked button has unmounted by then, so Chromium would otherwise ring the new focus even after a mouse click.
- **Decided by:** Coding Agent.

## 5. The bank section's own heading is hidden on its page, not removed

- **Context:** `BankConnectionSection` draws a "Bank connection" section heading, which repeats the page title. Another change is about to edit `BankConnection.jsx`.
- **Decision:** the bank page wraps the section in `.settings-bank`, which hides a direct `.section-head` child. `BankConnection.jsx` is untouched.
- **Alternatives:** remove the heading from `BankConnection.jsx`; leave the repeated heading.
- **Why:** it avoids editing a file another change is working on, and the page does not say its title twice. Once that change lands, the heading can move out of `BankConnection.jsx` and the rule can go.
- **Decided by:** the batch plan kept `BankConnection.jsx` out of this change; Coding Agent chose to hide the heading.
