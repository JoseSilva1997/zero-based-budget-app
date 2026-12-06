# Feature: Month Budget

**Changes:** [the Month Budget redesign](../key-decisions/2026-12-06-month-budget-redesign_decisions.md)

## Context

Month Budget is the working screen: one month's income, the groups and categories the money is allocated to, and what has been spent against each. It began as a table with an Income section above it and a Quick entry card. A round of design changes in December 2026 turned it into a month bar with three figures, a grid of group cards, and panels down the right edge for adding income and spending.

## What it does

- **Month switcher.** Previous and next arrows either side of the year and a three-letter month ("Nov"). The block has a fixed minimum width, so it never changes size as the month name changes. Beside it, **From … to …** shows the first and last day the month counts, as two date pickers showing day and month. They are saved per month. Left unset, the start is the day after the previous month's last counted day and the end is the month's last Friday (computed in `monthPeriod`, `database/repositories/months.ts`; only a date the user picked is stored).
- **Top bar buttons.** **Wallet**, **Delete month** (only while more than one month exists; same confirmation as before) and **New month**.
- **Three figures**, each a card with a title, a figure and a line under it, titles level along the top:
  - **Total Income**, in green, with an avatar per income entry under the figure (hover for who, source and amount) and an **Add income** button.
  - **Allocated**, with a "N% assigned" figure (red when the plan exceeds income) and a line saying what is unallocated, balanced or over income.
  - **Actual Spent**, with **Add spend** and **Import** buttons stacked at the right, "X% of plan" at the bottom right (red when over plan) and, when over plan, an "over plan" line. Its figure drops its pence in a narrow card.
  A card narrower than 320px keeps its buttons as icons only. A card turns red- or green-tinted when its plan is over income or balanced.
- **The budget bar** under the figures: spent, allocated and over, drawn as stacked pills with a small gap between fill and edge, a 3px gap where the red begins, and a tick at the income mark.
- **Allocations.** The heading row holds **Add group** at the far right; clicking it swaps the button for a name field and a second **Add group** button. Groups are shown in two columns that are independent of each other (opening a card moves only the cards below it in its own column); the order runs down the left column and on down the right. Below 1200px wide the columns stack.
  - **A group card** has a drag handle, an expand arrow, an icon in a coloured tile (chosen from 40 icons in 12 colours; stored with the group), its name with a small bar under it, and at the right its spent figure over its allocated figure, with the savings, delete and move buttons stacked beside them. Opening and closing the card slides smoothly.
  - **Over budget** a group's header and its card edge turn red; a savings group has a green edge and a lit savings button; an over-budget savings group shows red.
  - **Moving a group.** Drag its handle onto another group and the two **swap places**; the one you are over gets an accent border. The up and down arrow keys on the handle still move it one place. The order is shared by every month.
  - **A category row** has a funding-account chip, its name (a field only as wide as the name, with its entry count after it), a bar and what is left or over it ("£50 left", "£20 over"), and the same stacked figures and buttons as a group.
- **Add income** (a panel down the right edge). Who, an optional source and an amount, with the amount accepting sums; Enter or **Add income** adds it and returns to the source field. Under the form, **This month** lists every income entry for editing in place (who, source, amount) and removing, with an Undo toast; money back from an upload keeps its note.
- **Add spend** (a panel down the right edge; also **Ctrl+E**). Date, name, goes under, amount, note, each its own row with its label on the left; a past name offers suggestions that file the entry under the item it went to before. The date always shows its month ("5 Nov"). A footer lists the keyboard tips: the arrows change the date by a day, Tab moves on, Enter picks a suggestion or logs the entry, and the date stays for the next one. Below the form, **Just logged** lists the last entries with a remove button.
- **Import** opens the Upload transactions panel, which is also a panel down the right edge (see [upload transactions](upload-transactions_feature.md)). Its Fetch from bank dates start on the month's From and To.

## Limits

- The two-column order is by position, not by column: moving a group from one column to the other, or adding one, can move the card at the split between columns across.
- Two columns need width. The money columns in a row are about 138px, and group and category names shorten before they hide.

## Changelog

| Date | Change |
|---|---|
| 2026-12-06 | The screen as described above: the month's counting period (migration 13), group icons (migration 14), three figure cards with the bar, Income and Add spend as panels, two independent group columns with swap on drop, a savings group marked green, a stacked figure and button column in rows, smooth open and close. The old Income section, Quick entry card and Difference column are gone. |
