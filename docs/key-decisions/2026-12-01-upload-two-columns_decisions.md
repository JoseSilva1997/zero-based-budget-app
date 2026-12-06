# Statements and Fetch from bank side by side

**Related:** [upload transactions](../features/upload-transactions_feature.md), [bank connection](../features/bank-connection_feature.md), [one drop zone](2026-11-29-single-drop-zone_decisions.md), [Fetch from bank: start date and accounts](2026-12-01-bank-fetch-window_decisions.md)

## Two columns, split down the middle

**Context.** Fetch from bank sat in a row under the drop zone, so the second way to get transactions into the upload looked like a footnote to the first.

**Decision.** The upload box has two equal columns with a Ruled Line hairline between them. Statements (the drop zone and Choose files) are on the left and Fetch from bank (start date, account tickboxes, button) is on the right. Each column has an eyebrow title. The drop zone fills its column's height, and the Fetch button sits at the foot of its column, level with the bottom of the drop zone. Under 1024px wide, which the app reaches only through the View menu's zoom, the columns stack and the hairline runs across instead. When the app has no bank connection at all, the drop zone takes the full width.

**Alternatives.** Tabs for the two sources: these hide one way in, and a month often uses both. A wider drop zone with the fetch at its side: this gives the two sides unequal weight for no reason.

**Why.** The Engineer asked for the box to be divided down the middle. Equal halves show that the two sources are equal ways in.

**Decided by:** the Engineer (the split); the Coding Agent (titles, alignment, breakpoint).

## The file list runs across both columns

**Context.** The box lists the files already in the upload and the files held for Review. A fetched file and a dropped one end up in the same list.

**Decision.** The list stays where it was, across the full width of the box above the two columns. Errors (a refused file, a refused fetch) also go across the full width, below the columns.

**Alternatives.** The list under the drop zone in the left column: then a fetch adds a line to the other column, and long file names have half the width.

**Why.** The list belongs to the upload, not to one source, and a full-width line keeps the file name, account and row count readable.

**Decided by:** the Coding Agent.

## Greyed, not hidden, when no bank account is linked

**Context.** Fetch from bank appeared only when a linked bank account pointed at one of your accounts. Without one, nothing showed that the app can fetch from a bank.

**Decision.** The column is always shown when the app has a bank connection. If no account is linked (no key, nothing linked, or only a link to an account deleted since), the title is muted, the date and the button are at .4 and disabled, there are no tickboxes, and a line at full strength says "No bank account is linked. Link one in Settings, under Bank connection." The disabled button names that line as its description (`aria-describedby`), so a screen reader says why it is off. The column is drawn in this state while the status loads, so the box opens split and does not jump, and stays in it if the status cannot be read (a damaged key file), rather than vanishing.

**What "linked" means.** The upload only offers a linked bank account whose app account is in `review.accounts`. That check stays. `getReview` builds `review.accounts` from `listAccounts`, which is every account in the app, not only the accounts that have files in the upload. So the check removes only a link to an account that has since been deleted. The links are kept with the key, outside the database, and deleting an account does not clear them. `addSyncedRows` would refuse such a fetch ("That account is no longer in your list"). Nothing that can be fetched is hidden by the check.

**Alternatives.** Hide the column as before: this is the reason for the change. Show it enabled, with the button explaining the problem when pressed: this gives a button that cannot work.

**Why.** The Engineer asked for the option to be only visually disabled when no bank accounts are linked. The hint is the one thing in the column that can be acted on, so it is not dimmed.

**Decided by:** the Engineer (greyed, not hidden); the Coding Agent (the stale-link finding, the hint).
