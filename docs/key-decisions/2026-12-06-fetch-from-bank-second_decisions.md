# Statements first, and Fetch from bank's dates

**Related:** [upload transactions](../features/upload-transactions_feature.md), [bank connection](../features/bank-connection_feature.md), [statements and Fetch from bank side by side](2026-12-01-upload-two-columns_decisions.md), [Fetch from bank: start date and accounts](2026-12-01-bank-fetch-window_decisions.md)

## Statements first, the fetch second and greyed without a bank

**Context.** Fetch from bank was the panel's first section. With no bank connected, the first thing the panel showed was a disabled dropdown saying "No accounts" above greyed dates and a disabled button: a dead end at the top.

**Decision.** Statements come first, then the "or", then Fetch from bank. When the app has a bank connection, the fetch section is always drawn. If nothing can be fetched, it is greyed and disabled as before. Its line says what to do. With no key (or a saved connection that cannot be read), the line is "Connect a bank in Settings to fetch from it." With a key but nothing linked, the line stays "No bank account is linked. Link one in Settings, under Bank connection." The line is text only: the panel has no way to open Settings, because the screen switch lives in `renderer/main.jsx`.

**Alternatives.** Hide the fetch without a bank: the Engineer wants it seen as an option. A button to Settings in the line: this needs a navigation hook from main.jsx into the sheet, which can come later.

**Why.** The Engineer: "the Fetch from bank should still appear but be disabled. The idea is to let the user know that's an option."

**Decided by:** the Engineer (order, shown but disabled); the Coding Agent (the two lines, text only).

## The dates read "28 Nov"

**Context.** The native date fields printed "28/11/2026", while the rest of Month Budget shows "28 Nov".

**Decision.** Each date is a `DatePick` (`renderer/ui/datepick.jsx`): a small button that shows the date with `shortDate`, over a hidden native date field whose calendar the button opens. The calendar keeps to min and max. Clearing the date in the calendar changes nothing, so the date shown is always the date used. The topbar's own `DayPicker` in main.jsx works the same way. It is left alone for now; it could move onto `DatePick` later.

**Why.** One date format across Month Budget.

**Decided by:** the Engineer (the format); the Coding Agent (a shared component).

## To: today, or the month's To if that is past; never after today

**Context.** The Engineer: "The Import 'to' should default to today if today is before the 'to' stated in this Month's From–to. Otherwise, it defaults to the day in the Month Budget's 'to'. Days in the future cannot be selected."

**Decision.** To starts on the sooner of today and the month's To (`fetchWindow` already did this). The calendar's latest day is today, or the month's last day if that is sooner, because the fetch itself (`monthWindow` in `main/bank/sync.ts`) refuses an end after the month's last day. From starts on the month's From, and its calendar stops at To, so From can't be after To. The sheet takes `today` as a prop so the tests can fix the day; without it, it is the computer's own day.

**Why.** A fetch can't see days that have not happened, and the value shown is the one fetched.

**Decided by:** the Engineer (the rule); the Coding Agent (the month's last day still caps it).
