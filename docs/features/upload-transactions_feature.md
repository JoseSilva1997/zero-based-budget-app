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
  - transactions outside the month. A month takes dates anywhere in the month before as well as its own, because its budget is made on the last Friday of the month before: November's upload takes 1 October to 30 November. Older rows, and rows after the month, are outside it; they are folded under Everything else and not imported unless you place them.
  - money in with no purchase to refund
- **The review goes one category at a time.** A rail lists every category of the month, and any other that something is already going into. The page beside it is one category: what the month will have spent on it against its plan, then three lists.
  - **In this category**: what will be imported there, ticked. Unticking takes it out, and it waits for another category. Its heading folds the list away to make room; it is open again on the next page.
  - **Probably … too**: rows the app thinks belong there but isn't sure of, and possible duplicates. Only categories in the month's plan are suggested; a row whose best guess is any other waits under Everything else with no suggestion. The category picker offers the month's plan only, too: to use another category, add it to the month's plan first.
  - **Any of these?**: everything else still waiting, with a search by name or amount when it has more than 12 rows, and a **Filter** button beside it: a date range and an amount range (sliders with two handles) and the bank accounts to show. The amount slider steps through the amounts in the list, so £2 and £2,000 are both easy to pick. Filters and search work together, the heading says "12 of 108", and both reset on another page. Ticking puts a row in the category.
  - **Next** goes to the next category with something in it. The rail marks the ones looked at, the ones this import takes over plan, and two counts: a green square for the rows going into a category, an amber one for the rows that may belong to it.
- **Everything else**, at the foot of the rail, holds what is in no category: rows still to place (each with a category picker and its likely answers as buttons, and the same search and filters as Any of these?), money back, rows matched to an entry already in the budget, and, folded, rows left out, rows outside the month and rows that can't be imported.
- **Undo** in the footer takes back the last change, and the one before it.
- **Confirm** writes everything that sits in a category, together. Whatever is not placed is left out; Everything else on the rail says how many are still to place. At none it turns green and says **All placed**, and the page says **Every transaction has a place** where the waiting list was.
- **Row actions.** Two buttons at the end of a row, always shown: the pencil for a note, and a menu with **Rename**, **Transfer**, **Leave out**, **Leave out, but remember**, **Refund of…** on money in and **Same as existing…** on a possible duplicate.
- **Same one** (or **Same as existing…**) links a bank row to an entry you already typed instead of creating a new one, and teaches the classifier.
- **Notes.** The pencil opens a note under the row, written onto the entry on Confirm. A matched row, a transfer or money back takes none, since it writes no entry.
- **Transfers** have their own page at the foot of the rail, above Everything else, with their count. They write nothing and have no tick. Only two things put a row there without you: the same amount leaving one of your accounts and arriving in another within a day, weekends left out so Friday to Monday counts (in this upload or any other), or a description giving another of your accounts' numbers; the row says which account. Card payments, direct debits and cash never pair, nor does a row that resembles one of your categories, and when two payments fit one arrival neither pairs, unless a name settles it: a description that has twice before been the other half of a move with one account is expected to be again (an account number counts the same). A name never makes a transfer on its own. Each pair is **one line** (From → To, the amount, the dates) that opens onto the bank's two rows; **Not a transfer** frees both. A half that is marked takes its only possible other half with it; with several, or one dated further away (up to 3 days), the row asks. One with none is under **Other half not found**. A row that only resembles transfers you marked before waits under Everything else with a **Transfer?** button. A transfer asks for no category; **Not a transfer** sends it back to Everything else, where it can be given one.
- **Teach without importing.** **Leave out, but remember** on a category's page writes no entry, but the classifier learns the category. Confirm works even when these rows are all there is.
- **Refunds.** Money in is matched to the purchase it gives back for: a purchase on the same card, from the same shop, up to 90 days earlier, with enough of it not yet refunded. The review suggests the likeliest one: the row sits in the purchase's category and reads "Refund of H&M, 5 Oct". **Refund of…** lists the others plus **No purchase**.
  - Any money in can be chosen as a refund of **any purchase**, not only one from the same shop: **Refund of…** has a search that lists recent purchases on every card and narrows by name or category as you type. It offers purchases from the 90 days before the money came in, with room left for it.
  - A refund of a purchase **in this month** is written as a negative entry on the purchase's line, so the line shows what was kept. A full return nets to nothing.
  - A refund of a purchase **in an earlier month** is written as **money back**: an income line in this month, ready to be given a job. The earlier month stays as it was, overspent if it was.
  - Money in with **no purchase** (cashback, someone paying you back, a salary) waits under Everything else; **Money back** keeps it as that.
  - Money in wears a green "+" amount, so it reads apart from spending. Money out shows a "−".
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
- **Labels** decide whether a row starts in its category or waits. `sortReview` in `renderer/lib/imports.js` turns them, and your decisions, into the one place each row is drawn.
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
| UI | `renderer/Upload.jsx` (the sheet and the files step), `renderer/Review.jsx` (the review), `renderer/lib/imports.js`, `renderer/styles/upload.css`; refund notes in `renderer/MonthGroups.jsx` and `renderer/MonthBudget.jsx` |

## Limits and what's parked

- **Formats:** CSV only, and only the four banks above.
- **Duplicate matching:** needs the exact same amount within 3 days. An entry typed with a different amount or date, or one entry covering two bank rows, isn't found and can't be matched yet.
- **Refunds:** one refund can't be split across two purchases. Refunds come from uploads only; a refund can't be typed by hand, and its amount is the bank's and can't be edited. A refund of a purchase on another card isn't suggested, though the search finds it.
- **Money back** goes to the card's owner, or the first household member for a joint account; change it on the income line.
- **Splitting:** one row can't be split across categories.
- **Pot moves:** Monzo's are left out of the review. Its CSVs mark them or list both sides at one minute; fetched from the bank they are two rows with the same name, day and opposite amounts. A purchase refunded in full on the same day looks the same and is skipped too, which leaves the budget right. If only one side is fetched (the pot isn't linked), it is shown.
- **Transfers:** pairing needs both accounts' statements, so a move to an account you don't import is one press (**Transfer?**) each time. A payment to someone else and the same amount from someone else into your other account within a day would pair; the row shows what it was matched to.
- **Taken out or left out:** a row taken out of a category waits for another only while the panel is open; reopened, it is under Left out.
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
10. [The review, one category at a time](../key-decisions/2026-12-26-review-by-category_decisions.md): the categories drive the review instead of the statement.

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
| 2026-12-26 | staging | The review goes one category at a time: a rail of categories, a page for each, and Everything else for the rest, with Undo. It replaces the list by account, its filter chips and **Lock transfers**. Previous imports show on the files step only, since an import can't be undone while another is in progress. |
| 2026-12-27 | staging | The rail's counts are coloured squares, an owner-approved exception in DESIGN.md: green for rows going into a category, amber for rows that may belong to it. |
| 2026-12-27 | staging | The review's footer no longer sums up what Confirm will write; the toast after it still does. |
| 2026-12-27 | staging | Transfers have their own page on the rail instead of a fold under Everything else. |
| 2026-12-27 | staging | A transfer is one you marked, or one matched between two of your own accounts. A guess from its description is now a **Transfer?** button instead of taking the row out of the import. |
| 2026-12-27 | staging | Monzo pot moves fetched from the bank are skipped, as they are in its CSVs. They used to show in the review, some ticked as money back. |
| 2026-12-27 | staging | A transfer is one line instead of two rows. Marking one half settles the other, or asks which it is, and names seen in earlier transfers help choose. |
| 2026-12-27 | staging | Transfers pair by themselves only within a day, not 3; Friday to Monday counts as one, since a bank may book on working days. Up to 3 days away is still offered. Card payments never pair, even when the feed gives no type. |
| 2026-12-27 | staging | "Any of these?" and "Still to place" can be filtered by date range, amount range and bank account. |
| 2026-12-27 | staging | Only categories in the month's plan are suggested. One the month lacks no longer appears on the rail because of a guess. |
| 2026-12-27 | staging | "In this category" folds under its heading. |
| 2026-12-27 | staging | A transfer no longer offers a category picker. One without its other half has its own **Not a transfer** button. |
| 2026-12-27 | staging | The rail's group names are larger and bolder, with a line between groups. |
| 2026-12-27 | staging | Only categories in the month's plan can be chosen in the review. Add a category to the plan to import into it. |
| 2026-12-27 | staging | When every transaction has a place, the rail and the page say so in green. |
