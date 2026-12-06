# 2026-12-06 key decisions: the slate palette and quieter figure cards

**Related:** [Month Budget](../features/month-budget_feature.md), [DESIGN.md](../../DESIGN.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

A design critique of the Month Budget redesign found that it had added a second palette on top of the tokens. It used Tailwind-style greens, a rose red, amber and slate surfaces as raw hex values, and redefined `--board`, `--raised`, `--well` and the rules inside `.group-card` and `.quick-sheet`. Those values were outside the contrast tests: button and chip borders measured 1.2–1.4:1. The figure cards had also brought back colour for healthy states: an amber "unallocated" line and a green "Perfectly balanced" card. The Engineer liked the muted look and the new red and green, disliked the old one ("shades of purple on shades of black", a heavy Wallet sheet, a metallic look, strong violet focus borders), and asked the Coding Agent to fix the palette rather than revert it.

## 1. The app moves to one muted slate theme, `slate`, and `obsidian` is retired

- **Decision:** the theme block in `renderer/styles/tokens.css` is now `[data-theme="slate"]`. Every neutral sits on hue 272 at low chroma: board L 0.165, raised 0.195, well 0.235. The ink and rule ramps are re-solved against those surfaces. The scoped overrides in `budget.css` and `quickentry.css`, and every raw hex value in `bar.css` and `budget.css`, are replaced with tokens. A persisted `obsidian` falls back to the default theme, which is `slate`.
- **Alternatives:** map the redesign back to the obsidian tokens; keep obsidian as a second theme; revalue obsidian under its old name.
- **Why:**
  - The Engineer preferred the muted look. Folding it into the tokens is what puts it under `tests/tokens-electron.cjs`.
  - A second theme would be one that nobody wants, kept up for nothing.
  - "Obsidian" no longer describes the palette.
- **Decided by:** Engineer chose the direction; Coding Agent chose the values and the rename.

## 2. Insets are lighter than cards

- **Decision:** `--well` is lighter than `--raised`. A field, a tray or a hover fill now reads as a lighter recess, not a hole cut to black. The ink ramp is also checked on `--well` (`faint on well`, `muted on well` in the tests). The month bar's track is filled with `--board` instead of `--well`, and the mini-bar track uses `--rule-faint`, so both stay visible where `--well` would vanish.
- **Alternatives:** keep `--well` darker than the board, as obsidian did.
- **Why:** the redesign's fields already worked this way and the Engineer liked them. A darker inset on a slate card read as a black slot.
- **Decided by:** Coding Agent.

## 3. Focus and hover are neutral, and nothing glows

- **Decision:**
  - A new `--focus` token (a lavender grey, oklch 0.76 0.08 285) is the colour of every focus indicator. `--ring` is a 1px line with no halo.
  - A new `--edge-hover` token (Drawn Edge pulled toward the ink) is the hover border, replacing "45% toward the accent".
  - The accent glows (`--glow-sm`, `--glow-md`), the theme card's halo, the Wallet mark's gradient and the wallet cards' corner sheens are removed.
- **Alternatives:** keep the violet ring but drop its halo; a pure white ring.
- **Why:** these were the specific things the Engineer called too strong. The focus colour still clears 3:1 on every surface (7.6:1 on `--well`, the lightest), so a quieter ring does not cost visibility.
- **Decided by:** Engineer named the problem; Coding Agent chose the treatment.

## 4. One red and one green, the new ones

- **Decision:**
  - `--breach` is the rose red the redesign introduced (oklch 0.645 0.215 16.5), and `--breach-fill` is derived from it instead of being a separate literal.
  - `--money-in` is the redesign's emerald (oklch 0.773 0.153 163). It is now the only green: the Total Income figure, the savings group's edge and button, and the upload review's money-in chips all use it, and the second savings green `#22c55e` is gone.
- **Why:** the Engineer liked these two colours. Using each as the only one keeps the One Red Rule and the single-green scope.
- **Decided by:** Engineer.

## 5. The figure cards give no colour to a healthy month

- **Decision:**
  - The Allocated card answers in plain words: "**$X** left to assign" (it was an amber "unallocated" line with a warning icon), or "Fully assigned" with a tick (it was a green "Perfectly balanced" card).
  - "Balanced" now requires income. Zero income minus zero allocated had made every blank month "Perfectly balanced".
  - A month with a plan and no income says "planned, waiting for income" and shows the empty bar. Before, it showed an all-red bar and a red card on day one.
  - Only "over income" tints the card.
- **Alternatives:** keep the green and record it as an exception to the One Failure Rule.
- **Why:** zero-based budgeting treats a fully assigned month as the resting state and unallocated money as ordinary. DESIGN.md had forbidden both colours, and the critique found the green "balanced" state firing on empty months.
- **Decided by:** Coding Agent recommended it, and the Engineer took the plan as a whole ("all at once").

## 6. The three cards share one shape and keep their words at 1280px

- **Decision:**
  - Every card is a title row (a name plus an aside or a button), the figure at `--text-30` and weight 600 with its pence always shown, and a foot.
  - Add spend and Import moved from a side column into Actual Spent's foot, and "N% of plan" moved to its aside.
  - The container query that hides button labels now applies under 210px instead of 320px.
  - The month numeral's 26px literal became the `--text-26` rung.
- **Why:** at the default 1280px window each card was 306px wide. That put every user in the icon-only tier, where two identical "+" buttons moved money in opposite directions, and Actual Spent dropped its pence beside two figures that kept theirs.
- **Decided by:** Coding Agent.
