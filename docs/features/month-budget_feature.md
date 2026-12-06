# Feature: Month Budget

**Changes:** [the Month Budget redesign](../key-decisions/2026-12-06-month-budget-redesign_decisions.md), [the slate palette and quieter figure cards](../key-decisions/2026-12-06-slate-palette_decisions.md)

## Context

Month Budget is the working screen: one month's income, the groups and categories the money is allocated to, and what has been spent against each. It began as a table with an Income section above it and a Quick entry card. A round of design changes in December 2026 turned it into a month bar with three figures, a grid of group cards, and panels down the right edge for adding income and spending.

## What it does

- **Month switcher.** Previous and next arrows either side of the year and a three-letter month ("Nov"). The block has a fixed minimum width, so it never changes size as the month name changes. Beside it, **From … to …** shows the first and last day the month counts, as two date pickers showing day and month. They are saved per month. Left unset, the start is the day after the previous month's last counted day and the end is the month's last Friday (computed in `monthPeriod`, `database/repositories/months.ts`; only a date the user picked is stored).
- **Top bar buttons.** **Wallet** and **New month** at the right. **Delete month** is in a small **…** menu right after the From/To dates, shown only while more than one month exists. Its one item, **Delete Mon YYYY…** ("Delete Dec 2026…"), is red (trash and label in the failure red, a red-tinted fill under the pointer or keyboard) and opens the same confirmation as before. The menu opens with a click, Enter, Space or the down arrow, and Escape or a click elsewhere closes it. The top bar stays on one row at 1100px and up.
- **Three figures**, each a card with the same shape: a title row (a dot, the name, and a note or a button at the right), the figure with its pence, and a foot along the card's bottom edge.
  - **Total Income**, in green, with an **Add income** button at the top right and an avatar per income entry in the foot (hover for who, source and amount).
  - **Allocated**, with "N% assigned" at the top right ("<1%" for a real share that would round to 0) and a foot that says, in plain words and no colour, "**$X** left to assign", "Fully assigned", or before any income "**$X** planned, waiting for income". Only "**$X** over income" is red, and only then is the card tinted.
  - **Actual Spent**, with "N% of plan" at the top right, or "**$X** over plan" in red, and **Add spend** and **Import** in the foot.
  The buttons keep their words at every window size; a card narrower than 210px (only reached by zooming in) shows them as icons.
- **The budget bar** under the figures: spent, allocated and over, drawn as stacked pills with a small gap between fill and edge, a 3px gap where the red begins, and a tick at the income mark. The line above it has no label, only a key at the right (Spent, Allocated, and Over when there is a breach): the bar draws the figure cards above it rather than a thing of its own. Until the month has income the bar is an empty outline with a line under it asking for the income (and naming what is already planned), so a month copied before payday is never shown as over.
- **Allocations.** The heading row holds **Add group** at the far right; clicking it swaps the button for a name field and a second **Add group** button. Groups are shown in two columns that are independent of each other (opening a card moves only the cards below it in its own column); the order runs down the left column and on down the right. Below 1200px wide the columns stack.
  - **A group card** has a drag handle, an expand arrow, an icon in a coloured tile (chosen from 40 icons in 12 colours; stored with the group), its name (a field only as wide as the name, growing up to the figures and ending in "…" past them; focused, the whole name scrolls inside it) with a small bar under it, and at the right its spent figure over its allocated figure, with the savings, delete and move buttons stacked beside them. Opening and closing the card slides smoothly.
  - **Over budget** a group's header and its card edge turn red; a savings group has a green edge and a lit savings button; an over-budget savings group shows red.
  - **Moving a group.** Drag its handle onto another group and the two **swap places**; the one you are over gets an accent border. The up and down arrow keys on the handle still move it one place. The order is shared by every month.
  - **A category row** has a funding-account chip, its name (a field only as wide as the name, up to the figures and then ending in "…", with its entry count right after it), a bar and what is left or over it ("£50 left", "£20 over"), and the same stacked figures and buttons as a group.
- **Add income** (a panel down the right edge). Who, an optional source and an amount, with the amount accepting sums; Enter or **Add income** adds it and returns to the source field. Under the form, **This month** lists every income entry for editing in place (who, source, amount) and removing, with an Undo toast; money back from an upload keeps its note.
- **Add spend** (a panel down the right edge; also **Ctrl+E**). Date, name, goes under, amount, note, each its own row with its label on the left; a past name offers suggestions that file the entry under the item it went to before. The date always shows its month ("5 Nov"). A footer lists the keyboard tips: the arrows change the date by a day, Tab moves on, Enter picks a suggestion or logs the entry, and the date stays for the next one. Below the form, **Just logged** lists the last entries with a remove button.
- **Import** opens the Upload transactions panel, which is also a panel down the right edge (see [upload transactions](upload-transactions_feature.md)). Its Fetch from bank dates start on the month's From and To.

## Limits

- The two-column order is by position, not by column: moving a group from one column to the other, or adding one, can move the card at the split between columns across.
- Two columns need width. The figures column in a row is only as wide as its figures (the allocated field is 120px), so a name has the rest of the row; group and category names end in "…" before they hide.

## Changelog

| Date | Change |
|---|---|
| 2026-12-06 | Delete month moves out of the top bar's right-hand buttons into a red item in a **…** menu after the From/To dates, and the month switcher loses its padded 500px minimum width. Together they keep the top bar on one row at 1280 and 1100px windows, with more than one month and with a wide Wallet amount. |
| 2026-12-06 | Group and category names size to their own text, like the category names in Settings: they grow up to the figures and only then shorten, ending in "…" instead of a clipped letter. The figures column is now as wide as its figures rather than two fixed 66px columns, so "Emergency fund" shows in full at the default window. |
| 2026-12-06 | The "Budget pacing" label over the month bar is gone; the line keeps only its colour key, at the right, since the bar just draws the figure cards above it. |
| 2026-12-06 | The app moves to the slate palette (see [DESIGN.md](../../DESIGN.md)). The figure cards share one shape, keep their button labels and pence at the default window, and drop the amber "unallocated" line and the green "Perfectly balanced" card (which also showed on empty months) for plain "left to assign" and "Fully assigned". A month with a plan but no income waits instead of turning red. |
| 2026-12-06 | The screen as described above: the month's counting period (migration 13), group icons (migration 14), three figure cards with the bar, Income and Add spend as panels, two independent group columns with swap on drop, a savings group marked green, a stacked figure and button column in rows, smooth open and close. The old Income section, Quick entry card and Difference column are gone. |
