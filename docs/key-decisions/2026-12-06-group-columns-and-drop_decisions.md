# 2026-12-06 key decisions: groups keep their column, and a drop between cards inserts

**Related:** [Month Budget](../features/month-budget_feature.md), [a month adopts the groups it shows](2026-12-06-month-adopts-groups_decisions.md), [the Month Budget redesign](2026-12-06-month-budget-redesign_decisions.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

Month Budget shows group cards in two columns. Until now the split was by position: a month put the first half of its groups (rounded up) on the left and the rest on the right. Since a month adopts the groups it shows, adding or adopting a group changed the half and pushed a card from the left column to the right. The only way to move a card was a drop onto another card, which swaps the two.

```mermaid
flowchart TD
    D[A group dragged over a column] --> C{Over a card?}
    C -- middle --> S[Swap with that card: order and column]
    C -- top edge --> B[Insert before that card]
    C -- bottom edge --> N[Insert before the next card, or at the column's end]
    C -- no: a gap, under the last card, an empty column --> G[Insert before the first card whose middle is below the pointer, or at the end]
    B & N & G --> Q{Where it already is?}
    Q -- yes --> X[Nothing, and no line]
    Q -- no --> M[moveGroupTo: column and the card it lands before]
```

## 1. Swap stays the default, and a drop between cards inserts

- **Context:** the Engineer prefers that dropping onto a card swaps the two, as now, but wanted a way to put a group in a chosen place.
- **Decision:** the middle of a card swaps, and the card keeps its accent border. A drop in the gap between two cards, on the top or bottom edge of a card, under a column's last card, or in an empty column inserts the group there. An accent line (`--accent`, 3px, no glow) shows where while dragging. A drop where the group already is does nothing and draws no line.
- **Alternatives:** insert only, with swap gone (what most boards do); a modifier key to choose between swap and insert.
- **Why:** swap is what the Engineer asked to keep. Insert at the edges and in the gaps needs no key to learn, and the line says which one a drop will do before it happens.
- **Decided by:** Engineer (swap by default, plus insert); Coding Agent (the targets).

## 2. The edge band is up to 28px, at most a quarter of the card

- **Context:** the 14px gap between cards is too thin to hit reliably while dragging.
- **Decision:** a card's top and bottom edge bands insert before it or after it; each is 28px, or a quarter of the card if that is less. The column stretches to the taller column's height, so the space under a shorter column's last card is a target too. The line is drawn in the gap with negative margins that take back its own height, so it moves no card.
- **Alternatives:** a fixed 50/50 split of each card (no middle left to swap); a wider gap while dragging (the cards would jump under the pointer).
- **Why:** a collapsed card is about 75px tall, so a quarter keeps a middle to swap on, and an open card still has a generous band at each edge.
- **Decided by:** Coding Agent.

## 3. Each group stores its column, and the column is global

- **Context:** the Engineer's rule: adding a group must never move an existing card to the other column.
- **Decision:** migration 16 adds `budget_groups.col` (0 left, 1 right, checked). It is global, like `sort_order`: a group sits in the same column in every month. A column shows its groups in the global order. `swapGroups` trades both the place in the order and the column; the new `moveGroupTo(db, id, col, beforeId)` puts a group into a column just before a card in it, or with `null` at the end of the whole order (the end of that column in every month).
- **Alternatives:** a column per month and group (in `budget_month_groups`), so each month could be laid out differently.
- **Why:** the order is already global, and a column per month would make a move in one month leave the others behind, which the Engineer has not asked for. One global column keeps the layout the same from month to month.
- **Decided by:** Engineer (cards never move across, column global like the order); Coding Agent (the storage).

## 4. The backfill takes each group's column from the latest month that shows it

- **Context:** the column was implied by each month's own split, so one group could be on the left in one month and on the right in another.
- **Decision:** for each group, the column it had in the latest month that adopts it (months by `month`, newest first). A group no month adopts takes its place in the whole global list, split in half the same way. The backfill runs only when the column is added.
- **Alternatives:** the month with the most adopted groups; the whole global list split in half.
- **Why:** the latest month is the one in use, and this keeps it exactly as it was. Before migration 15 every month showed the same groups, so older months mostly match it too; where a month showed a different set, a card can be on the other side from before.
- **Decided by:** Coding Agent.

## 5. A new group goes to the month's shorter column; an existing one keeps its own

- **Context:** a new group needs a column, and the global column of an existing group must not change when another month adopts it.
- **Decision:** a brand-new group, made by **Add group**, goes at the end of the column with fewer of that month's groups, the left on a tie. Adopting an existing group, by **Add group**, a copied month or a plan line, keeps its column.
- **Alternatives:** always the left column; the shorter column counted over every group rather than the month's.
- **Why:** the month it is made in is the one on screen, so that is where the columns should stay even.
- **Decided by:** Engineer.

## 6. Left and right arrows on the handle move a group across

- **Context:** the handle's up and down arrows were the keyboard path for reordering, and a drag between columns needs one too.
- **Decision:** up and down move a group one place within its column (no longer across the split). Left and right move it to the other column, at the same position or that column's end. Each move is announced in the existing live region ("Car moved to the right column, position 2 of 2."). The handle takes focus back once the card has remounted in its new column.
- **Alternatives:** up from the top of the right column wrapping to the end of the left, as the old one global list did.
- **Why:** with columns stored, "one place up" means in that column, and across is a different move with its own keys.
- **Decided by:** Engineer (left and right), Coding Agent (same position or the end).
