# Feature: categories

**PRs:** [#32](../pr-overview/pr32-categories_overview.md) · **Decisions:** [rename from this month](../key-decisions/2026-11-29-rename-from-this-month_decisions.md), [a month adopts the groups it shows](../key-decisions/2026-12-06-month-adopts-groups_decisions.md) · **Used by:** [upload transactions](upload-transactions_feature.md)

## Context

A budget line such as "Groceries" recurs every month, but the app used to store each month's copy as an unrelated row: starting a month cloned the previous month's groups and items with new IDs. Nothing could follow "Groceries" across months. That made renaming tedious, left duplicates impossible to clean up, and blocked any feature that learns from history, such as suggesting a category for a bank transaction.

## What it does

- Each budget line belongs to a **category** that is the same in every month. A month has one **plan line** per category (its planned amount that month).
- **Renaming or moving** a line changes the category in every month, past ones included, when no earlier month has it.
- When an **earlier month has the line**, renaming or moving it asks first: **Every month** (as above) or **From this month on**. "From this month on" splits the category: earlier months keep the old name and group, this month and later ones get a new category. Cancel changes nothing.
- Adding a line or group by a name that already exists **reuses** it rather than creating a duplicate.
- **Settings → Categories** lists every category with its usage, and lets you:
  - **archive** one (hidden from pickers and new months, history kept)
  - **merge** one into another (the impact is shown first, and a backup is taken before writing)
  - **fold** a group: its heading is a button that hides or shows that group's categories, and a folded heading shows how many it holds. **Collapse all** at the top folds every group and becomes **Expand all**. Every group starts open each time the page opens; folding is not saved, and a group stays folded across an archive or a merge.

## How it works

```mermaid
erDiagram
    budget_groups ||--o{ categories : contains
    budget_months ||--o{ budget_month_groups : adopts
    budget_groups ||--o{ budget_month_groups : "adopted by"
    categories ||--o{ budget_items : "one plan line per month"
    budget_months ||--o{ budget_items : has
    budget_items ||--o{ budget_item_actual_entries : "spending against it"
```

- **Groups** ("Daily living") are shared by all months: name, icon, kind and order are the same everywhere. Each month **adopts** the groups it shows (`budget_month_groups`, migration 15), and always has the groups its plan lines are in.
- **Categories** ("Groceries") belong to a group and are shared by all months.
- **Plan lines** (`budget_items`) are one category's planned amount in one month, unique per (month, category).
- **Entries** record spending against a plan line, so each entry knows both its month and its category.

| You do | What happens |
|---|---|
| Rename or move a line no earlier month has | The category changes in every month |
| Rename or move a line an earlier month has | Asks "From this month on" or "Every month" |
| … and pick "Every month" | The category changes in every month, past ones included |
| … and pick "From this month on" | A new category (same default account; same group just after the old one, or the end of the new group) takes this month's and later months' lines, their entries, and upload rows categorised as the old one in uploads for those months. Earlier months keep the old category. |
| Delete a line from a month | Only that month's line goes; the category is deleted once nothing uses it |
| Add a group to a month | The month adopts the group by that name, or a new one; no other month changes |
| Remove a group from a month | That month's lines go and the month stops showing it; other months keep it. A group no month has and no category uses is deleted |
| Archive a category | Hidden from pickers and new months; history kept |
| Merge A into B | Lines and entries move to B; same-month lines are summed; A is deleted |
| Start a new month | Copying adopts the source month's groups and copies the plan lines of non-archived categories; Start empty adopts no groups |

A split, in months M-1, M and M+1, renaming in M:

```mermaid
flowchart LR
    subgraph before["Before"]
        A1["M-1 line"] --> C1["Lakeside"]
        A2["M line"] --> C1
        A3["M+1 line"] --> C1
    end
    subgraph after["After 'From this month on'"]
        B1["M-1 line"] --> D1["Lakeside"]
        B2["M line"] --> D2["Harbour Tickets (new)"]
        B3["M+1 line"] --> D2
    end
    before --> after
```

The rules a split keeps:

- **One transaction.** The new category, the lines and the upload rows move together or not at all (`splitCategory`).
- **Upload rows follow by month.** Rows categorised as the old category move when their upload belongs to month M or later, so the classifier learns the old category from earlier months and the new one from the rest.
- **Names clash as a rename does.** If any category in the target group already has the new name, the change is refused and points at merging in Settings. That includes the old category itself, so moving back into the old group is refused too.
- **Same name means every month.** A change of case or spacing only is the same name, so it renames every month without asking.
- **No earlier month, no split.** From the first month a category has, "from this month on" is every month, so the app doesn't ask.
- **The old category stays active.** It isn't archived, so the classifier keeps learning it from earlier months and it can be picked again.

Existing databases were converted by migration 8, which runs after an automatic backup. It merges per-month copies by name and keeps every entry attached.

## Where the code lives

| Area | Files |
|---|---|
| Schema and migration | `database/schema.sql`, `database/migrations.ts` |
| Category rules (rename, split, prune, archive, merge) | `database/repositories/categories.ts` |
| Month reads and writes | `database/repositories/months.ts` |
| IPC | `main/ipc/categories.ts`, `main/ipc/groups.ts`, `main/ipc/items.ts` |
| UI | `renderer/Settings.jsx` (Categories), `renderer/MonthGroups.jsx` (the rename and move question), `renderer/ui/overlays.jsx` (`ChoiceDialog`), `renderer/store.jsx` |

## Limits and what's parked

- Groups can't be merged; renaming a group into an existing name is refused.
- A category's name and group can't differ between months. "From this month on" gives later months a new category instead.
- A split can't be undone from the app. Moving the line back into the old group meets the old category's name, so a split move has no Undo. Joining the two again is a merge in Settings.
- Dashboard cards that look at the old category keep looking at it after a split. Pick the new one from the card's menu.
- A merge can only be undone by restoring the backup it takes.

## Changes

1. [#32](../pr-overview/pr32-categories_overview.md): month-independent groups and categories, migration 8, archive and merge.
2. [Rename from this month](../key-decisions/2026-11-29-rename-from-this-month_decisions.md): renaming or moving a line with history asks "From this month on" or "Every month", and the first splits the category.

## Changelog

| Date | PR | Change |
|---|---|---|
| 2026-10-18 | #32 | Feature introduced. |
| 2026-11-29 | staging | Renaming or moving a line an earlier month has asks "From this month on" or "Every month"; the first splits the category at that month. |
| 2026-12-01 | staging | Settings → Categories folds by group (each heading is a disclosure that shows the group's count while folded) or all at once (Collapse all / Expand all). |
| 2026-12-06 | staging | A month adopts the groups it shows (migration 15). Removing a group from a month no longer archives it, and an emptied group stays in the months that adopted it. See [decisions](../key-decisions/2026-12-06-month-adopts-groups_decisions.md). |
