# 2026-12-01 key decisions: where a bank account's own name is kept

**Related:** [bank connection](../features/bank-connection_feature.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

BankSync names an account "Bank Name ••1234", which says little when a household has several accounts at one bank. The Engineer asked to be able to rename them in Settings → Bank connection.

## 1. In the keychain file, beside the links

- **Context:** the bank connection keeps its key, the accounts it last saw and the links (which of your accounts each bank account fetches into) in `userData/bank-connection.bin`, encrypted with the OS keychain, and not in the SQLite file.
- **Decision:** the name goes in the same file, as `names: { [bankAccountKey]: name }` on `Saved`. `status()` sends it as `label` (so every place that shows a label, the Upload sheet's tickboxes included, shows it with no change of its own), and BankSync's own label as `bankLabel`.
- **Alternatives:** a column on `bank_accounts` in the database; a setting in the settings table.
- **Why:** the name belongs to a BankSync account, and the database knows nothing of those: its only link to them is through this file. Kept here, it has the same life as the account list: it survives a refresh and a new key for any account still seen, goes with an account that disappears, and goes when the key is removed. The file is optional-field compatible: one saved before names existed reads as having none.
- **Decided by:** Engineer asked for renaming; Coding Agent chose the store.

## 2. An empty name means "BankSync's"

- **Decision:** a name is trimmed and capped at 60 characters (the field's `maxLength` says the same); an empty one deletes the entry rather than storing "", so the label falls back to BankSync's. The field shows BankSync's label as its placeholder while empty. A name for a key the list does not hold is refused with the same words as linking one.
- **Why:** there is no separate "reset" control to learn, and an empty label is never shown.
- **Decided by:** Coding Agent.

## 3. A slow answer from BankSync never writes over a newer change

- **Context:** `refresh()` and `saveKey()` read the file, wait for BankSync's account list, then write. A rename or link made during that wait was overwritten by the copy read before it (a tester renamed an account while a refresh was out and saw BankSync's label come back).
- **Decision:** both read the file again *after* BankSync answers and merge the new account list onto that copy, never onto the one read before the wait. A refresh whose key was removed or replaced meanwhile writes nothing and says so, so it cannot bring a removed key back. In Settings, every control in the list (names, selects, Refresh, Remove key) stays disabled while any write is out, counted rather than flagged, so a quick write settling mid-refresh does not free the others.
- **Why:** the file is the one source of truth and the main process is the only writer; re-reading at the write is the smallest rule that keeps every write, and disabling the list keeps the screen from showing a state the file no longer has.
- **Decided by:** Coding Agent, after the tester's report.

## 4. Housekeeping in the same change

- `BankConnectionSection` no longer draws its own "Bank connection" heading; the Settings hub's category page titles it. The `.settings-bank > .section-head { display: none }` rule that hid it (recorded in the [settings hub decisions](2026-12-01-settings-hub_decisions.md), left as written) is removed.
- The account select grew 18px wider on hover because `select.btn:hover` (0,2,1) restated the 26px chevron gutter over `select.account-select` (0,1,1). History's compare selects (`.btn.hist-cmp-sel`, (0,2,0)) had the same jump. Fixed at the root: controls.css sets the 26px gutter at rest only, so a narrower gutter a screen sets holds on hover too, for every select. `tests/bank-connection-electron.cjs` hovers the bank, Household and History selects with the real mouse. The bank select left `account-select` for its own `.bank-link-select`: it is sized to its value, so it keeps the full 26px gutter at rest as well (the narrow one ran "Don't fetch" into the chevron) and takes a common 120px minimum so the column lines up.
- Disabled bank controls dim to 40% opacity, as the upload sheet's footer buttons do; scoped to the list rather than a global `.btn:disabled`, which would change every other screen's disabled buttons unreviewed. The busy Refresh keeps full ink so its spinner reads, and keeps its width: its label is hidden under the centred spinner (with an `aria-label` for its name) rather than pushed aside.
