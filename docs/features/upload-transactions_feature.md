# Feature: upload transactions

**PRs:** [#32](../pr-overview/pr32-categories_overview.md) (groundwork) · [#33](../pr-overview/pr33-upload-transactions_overview.md) · **Builds on:** [categories](categories_feature.md)

## Context

Every actual entry used to be typed by hand: a month of spending across several bank accounts meant dozens of entries, each a chance for a typo or a missed transaction. The banks already have that data and export it as CSV. The Engineer wanted the app to read those exports, but still to see and approve every row before anything reaches the budget.

## What it does

- **Import** in Month Budget opens the Upload transactions panel down the right edge, with two ways in, one above the other: **Statements** first, one drop zone, then an "or", then **Fetch from bank** (see [bank connection](bank-connection_feature.md); the drop zone is alone when the app has no bank connection at all). With no bank connected, Fetch from bank is still there, greyed and disabled, with the line "Connect a bank in Settings to fetch from it.", so the option is seen; with a bank connected but none of its accounts linked, the line says to link one. Its **From** and **to** dates read "28 Nov", as Month Budget's own do: **from** starts on the month's From, **to** on the month's To, or today if that is sooner. No day after today can be picked, and From can't pass To. You drop (or choose) the CSV statements downloaded from the bank, as many as you like, for any of your accounts. They are held in the box, not sent yet.
- **Which account.** Pressing **Review** asks, in one dialog, which account each held file is for. Where the file makes it clear, its account is already chosen: the one account whose bank reads the file and, where the file names its account number (Lloyds, NatWest), whose number it is; for Monzo and Revolut, which name no account, the one account on that bank. **Add and review** sends them in order. A refusal ("This is the statement for ••1234, not Joint.") is said on that file's line; an account with no bank yet sets its bank up on that line, and the file is sent again. Once every file is in, the review opens.
- The files already in the month's upload, dropped or fetched, are listed across the top of the box over both ways in, with their account, and can still be removed. Review with no file held goes straight to the review.
- Supported banks: **Monzo, Lloyds, Revolut, NatWest**. Monzo's shorter export (ID, Created, Title...) is read too, and a Lloyds export with only some of its columns chosen.
- The app reads every transaction and suggests a category, learning from earlier uploads. It flags anything that needs attention:
  - possible duplicates of entries you already typed
  - transactions already imported
  - transactions outside the month. A month takes dates anywhere in the month before as well as its own, because its budget is made on the last Friday of the month before: November's upload takes 1 October to 30 November. Older rows, and rows after the month, are outside it; they start unticked and fold under "N rows outside this month".
  - money in with no purchase to refund
- You review one list, fix what's wrong, and press **Confirm** once. The entries are written together.
- **Row actions.** Every row ends in two buttons, shown on hover: the pencil for a note, and a menu (the chevron) with the row's other options. **Transfer** is always there (ticked when the row is one); **Refund of…** on money in; **Same as existing…** on a spend that may already be typed in; **Unlink** on a matched row.
- **Ticking a transfer** makes it a spend again, ticked: it is imported once it has a category. **Lock transfers**, a switch above the list, turns that off: a transfer's tick is disabled until it is switched back to a spend from its menu. The switch is remembered for every upload, and starts off.
- **Same as existing** links a bank row to an entry you already typed instead of creating a new one, and teaches the classifier.
- **Notes.** The pencil opens a note under the row, written onto the entry on Confirm. A matched row, a transfer, money back or a blocked row takes none, since it writes no entry; its pencil is there but disabled.
- **Transfers.** A row marked as a transfer, or guessed to be one, shows only its "Transfer" chip. It writes nothing, so a category check, a possible duplicate or a date outside the month has nothing to say about it.
  - Transfers leave their account's rows for one **Transfers** section at the foot of the list, closed until opened ("3 transfers"). Opened, each account's transfers sit under a quiet line naming the account and its bank.
  - An account's separator counts its rows without its transfers. An account whose rows are all transfers has no section of its own.
  - Marking a row as a transfer moves it into the section; switching it back to a spend (from its menu, or by ticking it) moves it back to its account.
  - Under a filter, the transfers it finds are in the section too, which starts open.
- **Teach without importing.** Pick a category for a row and leave it unticked: Confirm writes no entry for it, but the classifier learns its category. The footer counts these ("3 to learn from"), and Confirm works even when they are all there is.
- **Refunds.** Money in is matched to the purchase it gives back for: a purchase on the same card, from the same shop, up to 90 days earlier, with enough of it not yet refunded. The review suggests the likeliest one, and the row reads "Refund of H&M, 5 Oct" where its labels would be. **Refund of…** in the row's menu lists the others plus **No purchase**.
  - Any money in can be chosen as a refund of **any purchase**, not only one from the same shop: **Refund of…** has a search that lists recent purchases on every card and narrows by name or category as you type. It offers purchases from the 90 days before the money came in, with room left for it.
  - A refund of a purchase **in this month** is written as a negative entry on the purchase's line, so the line shows what was kept. A full return nets to nothing.
  - A refund of a purchase **in an earlier month** is written as **money back**: an income line in this month, ready to be given a job. The earlier month stays as it was, overspent if it was.
  - Money in with **no purchase** (cashback, someone paying you back, a salary) starts unticked; ticked, it becomes money back.
  - Money in wears a green "+" amount, and a green "Money in" chip when it has no purchase, so it reads apart from spending. Money out shows a "−".
- The month view says what came back: a purchase reads "£50.00 returned 11 Oct", or "…as money back in November"; a refund names its purchase; a money-back line says what it was for and when it arrived.
- **Undo** reverses an upload, removing only the entries and money-back lines it created.

## How it works

```mermaid
flowchart LR
    D["CSVs dropped<br/>in the box"] --> S["Review: an account<br/>for each file<br/>(guessed where clear)"]
    S --> A["Each file sent<br/>for its account"]
    A --> B{"Right bank,<br/>right account,<br/>new file?"}
    B -- no --> X[Refused with a reason]
    B -- yes --> C["Bank preset:<br/>date, amount, merchant"]
    C --> E[(Saved upload rows)]
    E --> F["Classifier:<br/>suggests a category"]
    E --> G["Reconcile:<br/>duplicates, already imported"]
    F --> H[Labels]
    G --> H
    H --> I[Review]
    I --> J[Confirm: write entries]
```

- **The guess.** `import:guessAccount` reads a held file before it is sent and answers with an account only when exactly one fits: its bank's preset recognises the header and, if the file names an account number, that account recorded the same number from an earlier statement. The pure half is `guessStatementAccount` in `main/import/pipeline.ts`.
- **Banks.** Each account is linked once to a bank. A built-in preset per bank turns its CSV into the same row shape. A preset recognises its bank by the columns it requires and the ones it may also write, so an export that leaves optional columns out (Lloyds without its account or balance) still matches; without account columns, the statement isn't checked against the account. Monzo's shorter export has no transaction type, so a pot move is recognised as two rows with the same title, opposite amounts and the same minute, and dropped.
- **Classifier.** Runs locally (TF-IDF + nearest neighbours) and learns from confirmed rows, "Same as existing" links, rows marked as transfers, and unticked rows whose category you picked. A category it guessed itself never teaches it. It depends on [categories](categories_feature.md): it predicts a category that means the same thing in every month.
- **Labels** decide each row's default (ticked or not) and are colour-coded by severity: amber for "check this", red for "can't be imported".
- **Refunds.** Money in looks for its purchase among entries already in the budget and the debit rows of the same upload that are being imported. Merchant names are compared by their words ("H&M" and "H & M" are one word, references and town names drop out); the most alike wins, then the most recent. Several partial refunds can each take a share of one purchase; your own choices take their share before suggestions do. A refund is an entry with a negative amount, so every total that sums entries nets it without knowing about refunds.

```mermaid
flowchart LR
    C["Money in"] --> P{"Purchase?"}
    P -- "this month's" --> R["Negative entry<br/>on the purchase's line"]
    P -- "an earlier month's" --> M["Money back:<br/>income line this month"]
    P -- none --> T{"Ticked?"}
    T -- yes --> M
    T -- no --> N[Nothing written]
```
- **Lifecycle.** Each month has at most one pending upload, saved until you confirm or discard it.

```mermaid
stateDiagram-v2
    [*] --> Pending: first file added
    Pending --> [*]: Discard
    Pending --> Imported: Confirm
    Imported --> Pending: Undo
```

## Where the code lives

| Area | Files |
|---|---|
| Reading CSVs and presets | `main/import/csv.ts`, `main/import/presets/`, `main/import/clean.ts` |
| Fingerprint, classifier, labels, refunds, the account guess | `main/import/fingerprint.ts`, `classifier.ts`, `labels.ts`, `refunds.ts`, `pipeline.ts` |
| Saved uploads | `database/repositories/imports.ts`, `database/repositories/banks.ts` |
| IPC | `main/ipc/imports.ts` (contract in its header) |
| UI | `renderer/Upload.jsx`, `renderer/lib/imports.js`, `renderer/styles/upload.css`; refund notes in `renderer/MonthGroups.jsx` and `renderer/MonthBudget.jsx` |

## Limits and what's parked

- **Formats:** CSV only, and only the four banks above.
- **Duplicate matching:** needs the exact same amount within 3 days. An entry typed with a different amount or date, or one entry covering two bank rows, isn't found and can't be matched yet.
- **Refunds:** one refund can't be split across two purchases. Refunds come from uploads only; a refund can't be typed by hand, and its amount is the bank's and can't be edited. A refund of a purchase on another card isn't suggested, though the search finds it.
- **Money back** goes to the card's owner, or the first household member for a joint account; change it on the income line.
- **Splitting:** one row can't be split across categories.
- **Transfers:** not paired automatically across accounts.
- **Thresholds:** the classifier's are untuned starting values.
- **The account guess** needs the account number recorded from an earlier statement for a bank whose files name one: a first Lloyds or NatWest upload is chosen by hand. Two Revolut accounts are never told apart by the products in the file.

## Changes

1. [#32](../pr-overview/pr32-categories_overview.md): month-independent categories, so a predicted category means the same thing in every month (groundwork).
2. [#33](../pr-overview/pr33-upload-transactions_overview.md): banks, presets, classifier, reconcile, labels, the upload sheet, Confirm and Undo.
3. [#37](../pr-overview/pr37-upload-review_overview.md): review improvements: notes on rows, teaching the classifier from unticked rows, and reading headers that end in a comma.
4. [#47](../pr-overview/pr47-bank-export-variants_overview.md): Lloyds exports with chosen columns, and Monzo's shorter export.
5. [Refunds and money back](../key-decisions/2026-10-31-refunds_decisions.md): money in is matched to its purchase and netted, or kept as money back.
6. [Previous-month dates](../key-decisions/2026-11-29-previous-month-dates_decisions.md): a month takes rows dated in the month before.
7. [One drop zone](../key-decisions/2026-11-29-single-drop-zone_decisions.md): every statement goes in one box, and each file's account is chosen in one dialog at Review.
8. [Statements and Fetch from bank side by side](../key-decisions/2026-12-01-upload-two-columns_decisions.md): the box's two ways in as two columns, the fetch shown greyed when nothing is linked.
9. [Statements first, and Fetch from bank's dates](../key-decisions/2026-12-06-fetch-from-bank-second_decisions.md): the fetch under the statements and greyed with no bank, its dates as "28 Nov", ending today or on the month's To, never after today.

## Changelog

| Date | PR | Change |
|---|---|---|
| 2026-10-18 | #32 | Groundwork: categories shared across months. |
| 2026-10-18 | #33 | Feature introduced: Monzo, Lloyds, Revolut and NatWest CSV uploads with review, Confirm and Undo. |
| 2026-10-20 | #37 | Unticked rows with a category you picked teach the classifier without being imported. |
| 2026-10-20 | #37 | Fix: a Lloyds statement whose header line ends in a comma is no longer refused. |
| 2026-10-20 | #37 | Notes on review rows, written onto their entries. |
| 2026-10-30 | #47 | Lloyds exports with only some columns, and Monzo's shorter export, are recognised. |
| 2026-10-31 | staging | Refunds: money in is matched to its purchase and netted on its line in the same month, or written as money back in a later one. Migration 12. |
| 2026-10-31 | staging | Money-in chips (Money in, Refund, Money back) are green, an owner-approved exception in DESIGN.md. |
| 2026-10-31 | staging | Review amounts carry their sign: "−" for money out, a green "+" for money in. |
| 2026-10-31 | staging | Fix: a transfer shows only its "Transfer" chip, not "Check category" or other chips beside it. |
| 2026-10-31 | staging | A refund's labels lead with its **Refund of…** button instead of a "Refund" chip, which only repeated it. |
| 2026-10-31 | staging | Fix: a refund's purchase name runs on up to the row's actions instead of being cut at the labels column. |
| 2026-10-31 | staging | **Refund of…** on any money in, with a search to choose any purchase as what it refunds. |
| 2026-10-31 | staging | Each row ends in a note button and a menu (Transfer, Refund of…, Same as existing…, Unlink) instead of a button for each. |
| 2026-10-31 | staging | Money back leaves the category column empty instead of saying "Money back". |
| 2026-10-31 | staging | Ticking a transfer imports it as a spend; **Lock transfers** on the review stops that. |
| 2026-11-29 | staging | Transfers sit in one closed **Transfers** section at the foot of the review, grouped by account, instead of among each account's rows. |
| 2026-11-29 | staging | A row dated in the month before counts as in the month: no "Outside this month" chip, ticked like any other. Entries keep that date in the month view ("30 Oct"), and the day field can set it. |
| 2026-11-29 | staging | One drop zone for every statement instead of one per account; each file's account is chosen in one dialog at Review, pre-selected where the file makes it clear, with bank setup on the file's line. New channel `import:guessAccount`. |
| 2026-11-29 | staging | The drop zone is three times taller (201px), an easier target for a dragged file. |
| 2026-12-01 | staging | The box puts Statements and Fetch from bank side by side, split down the middle, stacked under 1024px; the file list runs across both. |
| 2026-12-06 | The upload sheet is a panel down the right edge, like Add spend, up to 940px wide (it was a centred sheet). The review table's tracks are defined once (`--upload-cols`): the labels column shrinks and wraps its chips before the names shrink. Fetch from bank's dates start on the month's From and To in Month Budget. |
| 2026-12-06 | staging | Fix: statements come first and Fetch from bank second. With no bank connected, Fetch from bank is shown greyed and disabled with "Connect a bank in Settings to fetch from it." Its dates read "28 Nov" (a button over the hidden date field, `DatePick` in `renderer/ui/datepick.jsx`) instead of the locale's "28/11/2026"; To starts on the month's To, or today if that is sooner; no day after today can be picked, and From can't pass To. |
