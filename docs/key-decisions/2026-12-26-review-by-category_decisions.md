# 2026-12-26 key decisions: the import review, one category at a time

**Related:** [upload transactions](../features/upload-transactions_feature.md) · replaces [lock transfers](2026-10-31-lock-transfers_decisions.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

The review was a list of transactions by account and day, with the category as one of its columns. The Engineer wanted the categories to drive it: a household knows its own categories, so the question should be what goes in each, not which category each row is.

## 1. One category at a time

- **Decision:** a rail lists every category, and the page beside it is one of them: what is in it, what probably belongs to it, and what is still waiting.
- **Alternatives:** three were built as working prototypes. **Buckets** showed every category at once, with a tray to drag from. **Budget sheet** was one column of categories with their rows beneath.
- **Why:** the Engineer tried all three and chose this one.
- **Decided by:** Engineer.

## 2. Where a transaction sits is the whole decision

- **Decision:** a tick puts a row in the category and imports it there; unticking takes it out. There is no separate "import this" tick.
- **Why:** two decisions per row (category, then tick) became one.
- **Consequence:** picking a category without importing, which teaches the classifier, is now "Leave out, but remember" in a row's menu.
- **Decided by:** Coding Agent.

## 3. A row taken out waits for another category, for as long as the sheet is open

- **Context:** the server stores only "unticked", which is also what "Leave out" stores.
- **Decision:** the sheet remembers which rows were taken out and keeps them waiting. Once it is closed they read as left out. Confirm treats both the same.
- **Alternatives:** a new column to tell them apart.
- **Why:** nothing is imported differently, and the row can still be placed from Left out. A migration can follow if it turns out to matter.
- **Decided by:** Coding Agent.

## 4. No tick on a transfer, so no Lock transfers

- **Context:** the switch existed because a transfer could be ticked by accident.
- **Decision:** transfers have no tick. They had a category picker at first, until the owner pointed out that they need no category (2026-12-27); **Not a transfer** frees one instead. They were folded under Everything else at first; the owner then asked for a page of their own (2026-12-27). The switch is gone from the review. The stored `lockTransfers` setting is left in place, unused.
- **Decided by:** Coding Agent.

## 5. Account sections and filter chips are gone

- **Decision:** a row names its account beside its date. What the filters found is now a place: probable rows on their category, the rest under Everything else.
- **Decided by:** Coding Agent.

## 6. A transfer is proved, not guessed (2026-12-27)

- **Context:** the classifier alone decided what was a transfer, so a payment that resembled one, even loosely, was left out of the import without being flagged.
- **Decision:** a row is a transfer when you mark it, when the same amount leaves one account and arrives in another within a day (3 at first; the owner's transfers take minutes; weekends are left out, because some banks book Friday evening's on Monday; one further away, up to 3 days, is offered, and still counts as a rival so an unrelated payment can't take its place), or when it gives another account's number. The classifier's guess is a **Transfer?** button on a row that waits.
- **Why:** a transfer is not imported, so a wrong one hides a spend, while a missed one costs a click. The pairing leaves every doubtful case alone for the same reason.
- **Consequence:** a regular move to an account that isn't imported needs that click each month.
- **Decided by:** the owner.

## 7. A transfer is one thing, not two rows (2026-12-27)

- **Context:** both halves were listed, so nothing showed that they cancel out, and each had to be marked by itself.
- **Decision:** a pair is one line, and marking or freeing it acts on both rows as one step to undo. The link isn't stored: two marked halves of the same amount pair up again on every read.
- **Names:** learned from past pairs on every read, needing two, all with the same account. They only choose between possible halves, so a payment with no arrival still waits.
- **Alternatives:** a stored link between rows (a migration, for a link the amounts and dates already give).
- **Decided by:** the owner (one line, finishing pairs, learning names); Coding Agent (not storing the link).

## 8. Only the month's own categories are suggested or offered (2026-12-27)

- **Context:** guesses come from every month's history, so an old holiday's category appeared on the rail among the month's own.
- **Decision:** a guess outside the month's plan is dropped, however sure it is. Nor can it be picked: the owner wants a category added to the plan on purpose, not by an import. One already placed there before this still shows, so it can be taken out. A row resembling one is still never paired as a transfer by itself.
- **Trade-off:** no hint when a spend really is for something not planned that month.
- **Decided by:** the owner.
