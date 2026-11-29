# 2026-11-29 key decisions: rename or move a line from this month on

**Related:** [categories](../features/categories_feature.md) · revisits decision 4 of [#32 categories](pr32-categories_decisions.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

Since #32, a line's name and group belong to its category, which every month shares, so renaming or moving a line changes every month, past ones included. Decision 4 of #32 chose that on purpose: if a name is really a different thing, make a new category and archive the old one. In practice that step was missed. While setting up a new month, a trip line was renamed for the next trip, and the earlier month's line for the first trip took the new name too.

## 1. Ask "From this month on" or "Every month" when an earlier month has the line

- **Context:** a rename is sometimes a correction (a typo, a better name for the same thing), which should reach every month, and sometimes a new thing that took over an old line, which should not. Only the person renaming knows which.
- **Decision:** renaming or moving a line whose category has a plan line in an earlier month asks first, in a dialog: "From this month on" or "Every month", with Cancel. "Every month" keeps the #32 behaviour. "From this month on" splits the category. A line no earlier month has is renamed or moved at once, as before, because both answers would do the same thing.
- **Alternatives:** keep #32 and rely on the user to make a new category; per-month name overrides (rejected in #32, and still rejected); always split and never ask; an Undo on the toast instead of a question.
- **Why:** the Engineer chose the question. Always splitting would turn every typo fix into a second category. Overrides bring back the ambiguity #32 removed. An Undo comes too late: the damage is in a month the user isn't looking at.
- **Decided by:** Engineer.

## 2. A split is a new category from month M on

- **Context:** "From this month on" has to leave earlier months exactly as they were, while this month and later ones read the new name or group.
- **Decision:** in one transaction (`splitCategory` in `database/repositories/categories.ts`):
  - A new category is created with the new name in the same group (or in the target group for a move). It takes the old one's default account, is active, and sorts just after the old one (or at the end of the target group).
  - Every plan line of the old category in month M or later moves to it. Entries hang off plan lines, so they follow.
  - Upload rows categorised as the old category in uploads for month M or later move too.
  - The old category keeps its name, group and earlier lines, and stays active.
- **Alternatives:** archive the old category after the split (#32's advice); rename the old category and give the earlier months the new one; move upload rows by their own transaction date rather than their upload's month.
- **Why:** earlier months keep the category they always had, so their totals, entries and history don't change. The classifier labels a row by the category of the entry it became, so the earlier months' rows still teach the old category and the later ones teach the new. Archiving the old one would stop it being learned at all, which isn't what the user asked for. An upload belongs to a month, and its rows are filed in that month whatever their dates, so the upload's month is the line to cut on.
- **Decided by:** Engineer (the split and the upload rows following by month); Coding Agent (sort order, keeping the old category active, cutting upload rows by their upload's month).

## 3. Name clashes are refused as they are today

- **Context:** an "Every month" rename or move onto a name another category in that group has is refused, with a pointer to merging in Settings. A split creates a category, so it could clash too, including with the old category itself.
- **Decision:** a split is refused when any category in the target group already has the name, the old one included, with the same message. A change of case or spacing only is the same name, so it renames every month and doesn't ask.
- **Alternatives:** reuse an existing category of that name (an automatic merge for later months); split anyway and let the unique index fail.
- **Why:** the same rule for both answers. Two categories becoming one is a merge, which has its own confirmation and backup, and shouldn't happen as a side effect of a rename.
- **Decided by:** Coding Agent.

## 4. A split move has no Undo

- **Context:** a move shows an Undo toast, which moves the line back to its old group. After a split, the old group still has the old category with the same name, so moving back is a clash.
- **Decision:** after "From this month on" the toast says what happened and offers no Undo. "Every month" keeps its Undo.
- **Alternatives:** an Undo that merges the new category back into the old one.
- **Why:** a merge takes a backup and has its own confirmation. Doing one silently from a toast would hide a write that can't be undone. The user can merge in Settings if the split was a mistake.
- **Decided by:** Coding Agent.

## 5. Dashboard cards stay on the category they were set to

- **Context:** a dashboard card can look at a category, or use one as a savings goal, by id. After a split, the card's category only has the earlier months.
- **Decision:** cards are left as they are.
- **Alternatives:** move cards to the new category.
- **Why:** the user said the new name is a different thing from this month on. The card was set up for the old thing. Moving it would quietly change what an "all time" figure counts. The card's menu can point it at the new category.
- **Decided by:** Coding Agent.
