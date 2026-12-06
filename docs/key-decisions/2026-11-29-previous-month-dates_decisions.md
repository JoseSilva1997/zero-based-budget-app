# 2026-11-29 key decisions: a month takes entries dated in the month before

**Related:** [upload transactions](../features/upload-transactions_feature.md), [dashboard](../features/dashboard_feature.md), [refunds](2026-10-31-refunds_decisions.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

The household makes each month's budget on the last Friday of the month before, so a month's budget pays for spending from the end of the previous month. The app treated a month as its calendar month. An entry dated 30 October on a November line was stored correctly, but the month view showed it as "30", which reads as 30 November; touching its day field rewrote it to 30 November; a new entry after it defaulted to 30 November; and the upload marked every October row "Outside this month".

## 1. The whole previous month, not from its last Friday

- **Context:** a month needs a range of dates it accepts. The budget is made on the last Friday of the month before, so the tightest honest range starts on that Friday.
- **Decision:** a month takes any date from the 1st of the month before to its own last day. November takes 1 October to 30 November; January takes 1 December of the year before to 31 January.
- **Alternatives:** from the previous month's last Friday (a different start day each month); the calendar month only (the old rule).
- **Why:** the Engineer chose the whole previous month. It is simple to state and to check, it needs no weekday arithmetic, and it never refuses a late receipt from the week before the Friday. The ranges of two months overlap, which is fine: an entry belongs to the line it is on, not to a date range.
- **Decided by:** Engineer.

## 2. No retroactive changes

- **Context:** existing databases already hold entries whose dates were rewritten into the budget month, and uploads already confirmed under the old rule.
- **Decision:** the fix applies to entries from now on. Nothing migrates or rewrites existing entries. Existing dates are read and shown as stored, including a date outside the new range (an old row ticked through "Outside this month"): it shows with its month ("12 Sep") and is not moved by touching its field.
- **Alternatives:** a migration that moves day-only dates back into the month before where an upload row says so.
- **Why:** the Engineer's rule: "No retroactive action, the fixes only apply to entries from now on." There is no reliable way to tell an entry that was really dated in the budget month from one that was rewritten into it.
- **Decided by:** Engineer.

## 3. The renderer works with the full date

- **Context:** the read model gave each entry `date` as "M/DD" and `spent_on` as "YYYY-MM-DD". The renderer used only the day of "M/DD", and wrote back `<budget month>-<day>`.
- **Decision:** the renderer reads `spent_on` and keeps it whole through every helper (`entryDate`, `clampEntryDate`, `stepEntryDate`, `entryDayLabel`, `parseEntryDay` in `renderer/lib/dates.js`). The store writes the date it is given; a name, note or amount edit sends no date. The read model is unchanged.
- **Alternatives:** keep "M/DD" and add the year from the month id; add a new field to the read model.
- **Why:** `spent_on` was already in the read model, so no backend change was needed, and a full date cannot lose its year at the turn of the year.
- **Decided by:** Coding Agent.

## 4. How the date field reads and is typed

- **Context:** the field held one or two digits. It now has to show and set a date in either of two months, and stay as fast as before for the common case.
- **Decision:** a date in the month itself shows the day alone ("5"), as before; one in the month before shows the day and month ("30 Oct"), the style the app already uses for dates on the upload review and refund notes. Typing a day keeps the month the date is in. A month may follow it, by name or number ("30 oct", "30/10"), but only this month or the month before; anything else is refused and the field goes back. ArrowDown past the 1st reaches the last day of the month before, ArrowUp comes back, and both stop at the ends of the range. The field commits only when the date changed, so tabbing through it never writes. It is 58px wide (was 44px) so "30 Oct" fits, the same for every entry so names stay in line; the "Just logged" day column widened to match.
- **Alternatives:** a native date picker (slow to type, and styled by the platform); a month toggle beside the day (another control on every row).
- **Why:** the day alone is still all that is typed for most entries, and the arrows already stepped days, so crossing into the month before is the same keys.
- **Decided by:** Coding Agent, following the Engineer's suggested keyboard behaviour.

## 5. A new entry starts on the latest entry's full date

- **Context:** a new entry defaulted to the latest entry's day. After an upload brought in 30 October entries, a typed entry defaulted to day 30 and was saved as 30 November.
- **Decision:** the default is the latest entry's full date, in the entry tray and in quick entry; with no entries, the 1st of the month.
- **Alternatives:** always default to today.
- **Why:** a run of receipts from one day still needs no re-typing, and a run from the month before stays in it.
- **Decided by:** Coding Agent.

## 6. Upload: a row from the month before is in the month

- **Context:** `main/import/labels.ts` labelled any row outside the calendar month "Outside this month", so it started unticked and folded away.
- **Decision:** `inBudgetMonth` decides it by the new range. A row dated in the month before carries no label and is ticked like any other; a row older than that, or after the month, still gets "Outside this month". The label's text and the fold's copy ("N rows outside this month") are unchanged, since they are still true of the rows that get them.
- **Alternatives:** a new info chip, "From last month", on those rows.
- **Why:** under the new rule those rows are simply in the month; a chip would be noise on most of every statement.
- **Decided by:** Coding Agent.

## 7. Spending timing counts the month before on day 1

- **Context:** the Dashboard's spending-timing chart and "Day half the month's spending has gone" read the day of the month from `spent_on`, so a 30 October entry on November's line counted as late-November spending.
- **Decision:** in `trendSeries`, an entry dated before its budget month counts on day 1 (that money had gone before the month's first day); an older entry dated after its month counts on its last day. Budget totals stay keyed by the budget month, as before.
- **Alternatives:** leave the calendar day; a separate "before the 1st" bucket drawn on the chart.
- **Why:** it is the honest place for that money in a chart of when a month's money goes, without a new bar on the chart.
- **Decided by:** Coding Agent.
