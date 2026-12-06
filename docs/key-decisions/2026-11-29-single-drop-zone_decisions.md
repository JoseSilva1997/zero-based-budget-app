# 2026-11-29 key decisions: one drop zone, the account chosen at Review

**Related:** [upload transactions](../features/upload-transactions_feature.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

The upload step used to draw one drop zone per bank account, and each file was sent for that account as soon as it was dropped. With several accounts that meant finding the right zone for every statement. The Engineer asked for a single box: drop every statement there, and say which account each one is for only when pressing Review.

## 1. Files are held until Review, then assigned in one dialog

- **Context:** with one box, a dropped file no longer says which account it is for, and the backend needs an account to read it (its bank's preset, its account number).
- **Decision:** dropped or chosen files are held in the sheet, listed in the box, and not sent. Review with files held opens one modal listing every held file with an account select; **Add and review** stays disabled until each has an account, then sends them in order with `imports.upload(month, accountId, file)`. A file that went in leaves the dialog; with none left, the sheet goes to the review. Cancel (or Escape) closes the dialog and keeps the held files. Review with nothing held goes straight to the review.
- **Alternatives:** ask for the account as each file is dropped, one small dialog per file; keep a zone per account beside the box.
- **Why:** the Engineer wanted to drop several statements at once and answer once, all together, rather than one dialog after another.
- **Decided by:** Engineer.

## 2. The account is pre-selected only when the file makes it unambiguous

- **Context:** the backend already knows enough to tell most statements apart: the preset that recognises a file's header, and the account number some banks write in every row.
- **Decision:** a new read, `import:guessAccount { text } -> { accountId | null }`, answers with the one account whose bank's preset recognises the header and, where the file names an account number, whose recorded `account_identifier` is that number. A file that names no account (Monzo, Revolut) is guessed as the one account on that format, if there is exactly one. Anything else is null and the select starts empty. The logic is pure (`guessStatementAccount` in `main/import/pipeline.ts`) so it is unit-tested without a database.
- **Alternatives:** no guess at all; guess the likeliest account even when two fit; for a file naming a number no account has recorded yet, guess the one account on that format with no number recorded.
- **Why:** a wrong pre-selection that the user does not notice sends a statement to the wrong account, which the backend refuses only when the account number is already known. Choosing nothing is the safe default when more than one account could fit. The last alternative was left out to keep to the approved rule; it would help a first Lloyds or NatWest upload, and is listed under the feature's limits.
- **Decided by:** Engineer chose pre-selecting only an unambiguous match; Coding Agent chose the exact rule and where it lives.

## 3. Bank setup happens on the file's line in the same dialog

- **Context:** an account with no bank yet (or a Revolut account without its product) answers `needs_bank`. The setup form used to replace that account's drop zone.
- **Decision:** the same `BankSetup` form opens on that file's line inside the dialog. Once the bank is set up, the file is sent again. Every file that needs a bank shows its form at once; refusals ("This is the statement for ••1234, not Joint.", "That file is already in this upload.") show on their file's line in the backend's own words.
- **Alternatives:** a second dialog over the first; send the file back to the box with a message.
- **Why:** the Engineer wanted every question about the upload in one dialog, and an answer next to the file it is about.
- **Decided by:** Engineer.

## 4. Files already in the upload stay in the box

- **Context:** the pending upload is saved per month, so a reopened sheet already has files in it, and the zones that used to list them are gone.
- **Decision:** the box lists them above the held files, each with the account it went to and its row count, and they can still be removed (`imports.removeFile`).
- **Alternatives:** list them only on the review.
- **Why:** a reopened upload should show what is already in it, and where each file went.
- **Decided by:** Engineer.
