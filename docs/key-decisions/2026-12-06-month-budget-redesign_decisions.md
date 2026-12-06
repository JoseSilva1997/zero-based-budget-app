# 2026-12-06 key decisions: the Month Budget redesign

**Related:** [Month Budget](../features/month-budget_feature.md), [upload transactions](../features/upload-transactions_feature.md), [bank connection](../features/bank-connection_feature.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

The Engineer reworked the Month Budget screen in many small steps, by looking at each change and saying what to do next. These are the choices that outlive the steps.

## 1. A month's counting period is stored per month, and only when chosen

- **Context:** the Engineer budgets from the day after the previous month's last counted day to the last Friday of the month, not by calendar month.
- **Decision:** `budget_months` gets `period_from` and `period_to` (migration 13). A NULL means the default, which `monthPeriod` computes from the previous month's end and the month's last Friday, so only a date the user picked is ever stored. `setMonthPeriod` and the `month:setPeriod` channel write them. The Upload sheet's Fetch from bank dates start on the same period, held inside the limits a fetch allows.
- **Alternatives:** store the defaults when a month is created; a single setting for all months.
- **Why:** a default computed on read follows the months around it (change the previous month's end and the next month's start follows), and the period differs month to month.
- **Decided by:** Engineer asked for the period; Coding Agent chose to store only picked dates.

## 2. Group icons are stored with the group, chosen from a fixed set

- **Decision:** `budget_groups` gets `icon` and `icon_color` (migration 14). The picker offers 40 lucide icons in 12 colours; the icons are imported by name in `renderer/GroupIcon.jsx` so the bundle holds only those. The colour is data, so it is set inline on the tile; nothing else on the screen uses an inline colour.
- **Alternatives:** a free choice of any icon; one colour per icon.
- **Why:** a fixed set keeps the bundle small and the screen coherent; the colour is a household's own and has to come from data.
- **Decided by:** Engineer asked for the picker; Coding Agent chose the set.

## 3. Migrated databases are refused by older builds

Migrations 13 and 14 are append-only, like the ones before them. A database opened by this version is refused by an older one (the newer-database check), so an installed copy cannot be downgraded over a migrated file.

## 4. Income and spending are entered in panels, not on the screen

- **Context:** the Income section above the table and the Quick entry card inside the page took the room of the figures they fed.
- **Decision:** the Income section and Quick entry card are removed. **Add income** lives on the Total Income figure, **Add spend** and **Import** on the Actual Spent figure; each opens a panel down the right edge (`Sheet` with the `quick-sheet` class), so the month stays in view beside it. The Income panel also lists and edits the month's income entries, so removing the section lost nothing. The Upload sheet became the same kind of panel, wider because its review is a table.
- **Alternatives:** keep the Income table as a collapsed section; a dialog in the middle of the screen.
- **Why:** the screen shows what the month adds up to, and the places to change it open on demand. A panel keeps the numbers visible behind the dim.
- **Decided by:** Engineer.

## 5. Dropping a group on another swaps them

- **Context:** with two columns, "move it under that group" had no clear meaning, and the drop line was drawn above or below a card in one column while the order ran across both.
- **Decision:** groups are shown in two independent columns (the first half of the order down the left, the rest down the right). Dragging a group onto another **swaps** them (`swapGroups`, channel `group:swap`), shown as an accent border on the target in place of the drop line. The arrow keys on the handle still move a group one place. The order stays shared by every month.
- **Alternatives:** keep insert-before-or-after with a drop line; deal groups left to right in alternation; store each group's column.
- **Why:** swapping is what the pointer shows when two columns are side by side. The first-half / second-half split keeps the order matching what you see, at the price of a card crossing the split when the count changes.
- **Decided by:** Engineer.

## 6. Green marks money in and a savings group

- **Context:** DESIGN.md allowed green only on the upload review's money-in chips and refused it for any budget state.
- **Decision:** the Total Income figure and its dot are green, and a savings group has a green edge and a lit savings button. Neither is a statement about spending: income is money in, and "savings" is a kind of group the household picked, not a verdict on how it went. An over-budget savings group is red, because failure still wins. Under-spending and on-plan still have no colour. DESIGN.md says so.
- **Decided by:** Engineer asked for the green; Coding Agent kept it off every under- and on-plan state.

## 7. Colours were taken from a mock-up, without its names

The Engineer's palette mock-up named household members by their real names. The repository is public, so the palette went in as hex values only: slate surfaces, a violet-tinted border and a rose for a breach. The trial of the full palette was reverted; only the values the Engineer kept are in `renderer/styles/tokens.css` and the screen's stylesheets.

## 8. Narrow windows: icons for buttons, whole pounds for figures

- **Decision:** a figure card narrower than 320px (measured on the card, with a container query) shows its buttons as icons and Actual Spent as whole pounds; the group and category money columns are about 138px so names keep the room. The Upload panel's table shrinks its labels column and wraps its chips before it shrinks the names.
- **Why:** the window the app opens at is narrow enough to hit these limits, and a name cut to two letters is worse than a label that wraps.
- **Decided by:** Engineer reported it; Coding Agent chose where to give.
