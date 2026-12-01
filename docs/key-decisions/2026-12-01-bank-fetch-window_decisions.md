# Fetch from bank: start date and accounts

**Related:** [bank connection](../features/bank-connection_feature.md), [upload transactions](../features/upload-transactions_feature.md)

## The fetch starts on the month's 1st, and can reach back a month

**Context.** Fetch from bank took every linked account from the 1st of the month before to the month's end. A month does take entries dated in the month before, but most of those were already fetched or typed into that month, so the wide window mostly brought duplicates to untick.

**Decision.** The start is a date input that defaults to the 1st of the month. It can go back to the 1st of the month before and forward to the end. The end stays fixed: the month's last day, or today if sooner. A fetch with no start (an older caller) also begins on the month's 1st.

**Alternatives.** A start and an end both chosen: the end has no useful choice, since nothing after today exists and nothing after the month belongs to it. A fixed "this month" / "this and last month" switch: a date covers both and also the common case of starting partway, after the last fetch.

**Why.** The usual fetch is this month only, and the reach back is still there when a month-before purchase was missed.

**Decided by.** The Engineer.

## The main process checks the start

**Context.** The renderer's date input already limits the range with `min` and `max`, but a typed date or another caller can send anything.

**Decision.** `monthWindow` in `main/bank/sync.ts` refuses a start that is not a real `YYYY-MM-DD` or falls outside the range, in plain words that name the allowed dates, before BankSync is asked. The renderer works the same range out in `fetchWindow` (`renderer/lib/imports.js`) for the input, and disables Fetch while the date is outside it.

**Why.** The range is a rule about what a month takes, so it belongs where the rows are fetched; the renderer copy only shapes the input.

**Decided by.** Coding Agent.

## Today is the computer's local day

**Context.** The first version took today from the UTC date in the main process and from the local date in the sheet. Ahead of UTC (London in summer at 00:30 on the 1st, Sydney on the 1st at 08:00), the sheet offered a start the main process refused.

**Decision.** Both use the local date. The main process runs on the same computer as the sheet, and a household's "today" is the one on its clock. A test pins three time zones and checks that every date the sheet offers is accepted.

**Decided by.** Coding Agent, after an independent test review.

## A month not started yet starts today

**Context.** An upload for December opened on 27 November would default its start to 1 December, after its own end (today). The sheet disabled Fetch with no reason given, and a call with no start sent BankSync an inverted window.

**Decision.** The default start is the earlier of the month's 1st and the end, in both the main process and the sheet, and any start after the end is refused. A start typed outside the range marks the field and says the range under it.

**Decided by.** Coding Agent, after an independent test review.

## A tickbox per linked bank account, not saved

**Context.** Every linked account was fetched each time, including one already fetched or not wanted this month.

**Decision.** One tickbox per linked bank account that is in the upload, labelled as in Settings, all ticked each time the sheet opens. Only ticked accounts are fetched; with none ticked the button is disabled.

**Alternatives.** Remembering the ticks between uploads: an untick is usually about this month, and a remembered one would quietly skip an account next month.

**Decided by.** The Engineer (ticks, not saved); Coding Agent (layout).
