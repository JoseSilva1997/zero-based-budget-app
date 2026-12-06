# 2026-12-06 key decisions: a month adopts the groups it shows

**Related:** [Month Budget](../features/month-budget_feature.md), [categories](../features/categories_feature.md), [#32 categories decisions](pr32-categories_decisions.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

Groups have been month-independent since #32. A month showed every group that was not archived, plus an archived group where it still had a plan line. So **Start empty** in the New month dialog still showed every group, and the trash on a group card archived the group, which hid it from every other month without lines in it. The Engineer's rule: "Groups are global and they're meant to be. A month can adopt a group or not. It's that simple."

```mermaid
erDiagram
    budget_months ||--o{ budget_month_groups : adopts
    budget_groups ||--o{ budget_month_groups : "adopted by"
    budget_groups ||--o{ categories : contains
    categories ||--o{ budget_items : "one plan line per month"
    budget_months ||--o{ budget_items : has
```

## 1. Adoption is stored in a link table

- **Decision:** migration 15 adds `budget_month_groups (budget_month_id, group_id)`, with a cascade on both sides. `listGroups` returns exactly the groups a month has adopted, in the global order, empty ones included. Groups stay global: name, icon, kind, collapsed state and order are on `budget_groups` and shared.
- **Alternatives:** work out what a month shows from its plan lines alone (an empty group could then never show); a group copy per month (what #32 removed).
- **Why:** a month must be able to show a group with no lines yet, and to not show a group it has never used. Only a stored choice can say both.
- **Decided by:** Engineer.

## 2. A month always adopts the groups its lines are in, by trigger

- **Decision:** three triggers in migration 15 insert the adoption whenever a plan line is added, a line is pointed at another category (a split or a merge), or a category moves to another group. Moving "Rent" into "Travel" in one month therefore adds "Travel" to every month that has a "Rent" line.
- **Alternatives:** adopt in each repository function that writes lines (add, copy, upload confirm, move, split, merge); or have `listGroups` also show any group with a line in the month.
- **Why:** a line in a group the month has not adopted would be invisible. The triggers keep that from happening on every write path, including ones added later, and `listGroups` stays a plain "what was adopted".
- **Decided by:** Coding Agent.

## 3. Existing months adopt exactly what they showed

- **Decision:** the migration backfills each month with every group that is not archived plus every archived group with a plan line in that month, which is the old `listGroups` rule. The backfill only runs when the table is created, so a second run cannot re-adopt a group a month has since dropped.
- **Alternatives:** adopt only the groups with lines (months would lose their empty groups on upgrade).
- **Why:** nothing should appear or disappear on upgrade.
- **Decided by:** Engineer.

## 4. New month: Start empty adopts nothing, a copy adopts the source's groups

- **Decision:** `insertMonth` adopts no groups. `copyMonth` adopts every group the source month has adopted, empty ones included, then copies the lines as before. A month started empty shows only **Add group** and a card saying "No groups in this month yet", which points at Add group.
- **Alternatives:** a copy adopts only the groups its copied lines are in.
- **Why:** copying the structure should copy all of it, including a group the household set up but has not filled yet.
- **Decided by:** Engineer (both rules); Coding Agent (the empty-state wording).

## 5. The trash un-adopts; `archived` is no longer used for groups

- **Decision:** `deleteGroup(id, monthId)` deletes the group's lines in that month (their entries cascade), removes the adoption, and prunes categories left with no line anywhere, as before. It no longer sets `archived`. Nothing in the app sets or reads `budget_groups.archived` now. The column stays, so older databases and backups keep their data; it is only read once, by the migration 15 backfill. The confirm dialog now reads "Remove "Bills" from this month?" and says other months keep the group.
- **Alternatives:** keep archiving a group no month uses with lines; drop the column (a table rebuild for no gain).
- **Why:** with adoption stored, archiving answered a question that no longer exists. Removing the group from one month must not touch other months.
- **Decided by:** Engineer (un-adopt); Coding Agent (what happens to `archived`).

## 6. A group lives while a month adopts it or a category uses it

- **Decision:** `pruneGroup` deletes a group only when it has no category and no month adopts it. So removing a group from the last month that has it, when it has no lines anywhere, deletes it; and an emptied group (its last line deleted, moved or merged away) now stays, empty, in the months that adopted it. Before, it was deleted from every month.
- **Alternatives:** never delete a group (Add group would keep offering abandoned typos); keep deleting a group as soon as its last category goes (a month would lose a group it adopted).
- **Why:** a month shows exactly what it adopted, so deleting a line must not remove its group. A group nobody uses is garbage, as a category with no line already is.
- **Decided by:** Coding Agent.

## 7. Add group is a combobox of the groups this month does not have

- **Decision:** the Add group field lists the groups this month has not adopted (`group:unadopted`, read when the field opens) and filters them as you type, ignoring case and spacing. It follows the ARIA "list autocomplete" combobox pattern: focus stays in the field; the arrow keys move a highlight named by `aria-activedescendant`; Enter takes the highlight or else the typed name; Escape closes the list and then the field. Picking a group sends its name to `group:add`, which reuses a group with that normalised name, so a pick never makes a duplicate. The list reuses the shared `.picker-option` rows and the floating-list recipe of quick entry's suggestions. It lives in `AddGroupControl` in `MonthGroups.jsx`, because the only combobox in the app (quick entry's name field) is written inline, not as a component.
- **Alternatives:** a native `<datalist>` (cannot be styled like the app, behaves differently per platform); extract quick entry's combobox into `renderer/ui/` (would touch quick entry, out of scope for this change); send the picked group's id rather than its name.
- **Why:** names are unique when normalised, so the name is enough, and `group:add` keeps one input shape.
- **Decided by:** Engineer (suggest existing groups); Coding Agent (the pattern and where it lives).

## 8. The Add group control is one height, closed or open

- **Decision:** the closed button and the open field's button both read "+ Add group", never wrap and never shrink. The name field has no vertical padding and stretches to the button's height, so the row is as tall as the button. A renderer test measures both with `app.css` loaded.
- **Alternatives:** fix the field's height in pixels.
- **Why:** the open button had been squeezed by the field until its label wrapped onto two lines (29px closed, 44px open), which moved the whole page. Taking the height from the button keeps the two states equal if the button's size ever changes.
- **Decided by:** Engineer (the requirement); Coding Agent (the approach).
