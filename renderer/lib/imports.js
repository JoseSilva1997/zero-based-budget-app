/* ============================================================
   Upload transactions: the few things the review sheet works out for itself.
   Pure, no React. Money is integer PENCE here, as the import channels send
   it, and dates are "YYYY-MM-DD".

   Everything else about a row (its labels, its default tick, its category)
   is the server's, recomputed on every read. These are only what has to
   follow a tick the moment it is made.
   ============================================================ */
import { MONTH_NAMES, daysInMonth, prevMonthId } from "./dates.js";

/** The dates Fetch from bank offers for a "YYYY-MM" month. The latest it can
 *  reach is the month's last day or today (the local day), whichever is sooner
 *  ('max'). The end starts on the month's last Friday, or on 'max' if that is
 *  sooner ('to'); the start on the month's 1st, or on 'max' for a month not
 *  started yet ('from'), and may reach back to the 1st of the month before
 *  ('min'). The same limits main/bank/sync.ts monthWindow checks.
 *
 *  'period' is the days the month counts ({ from, to }). When given, the
 *  start and end begin on those, held inside the limits above. */
export function fetchWindow(monthId, today = new Date(), period = null) {
  const pad = (n) => String(n).padStart(2, "0");
  const days = daysInMonth(monthId);
  const last = `${monthId}-${pad(days)}`;
  const now = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const max = last < now ? last : now;
  const [y, m] = monthId.split("-").map(Number);
  // getDay: Sunday 0 ... Friday 5.
  const friday = `${monthId}-${pad(days - ((new Date(y, m - 1, days).getDay() + 2) % 7))}`;
  const first = `${monthId}-01`;
  const min = `${prevMonthId(monthId)}-01`;
  const within = (d, lo, hi) => (d < lo ? lo : d > hi ? hi : d);
  let from = first < max ? first : max;
  let to = friday < max ? friday : max;
  if (period && period.from && period.to) {
    from = within(period.from, min, max);
    to = within(period.to, from, max);
  }
  return { min, from, to, max };
}

/** A row waiting on a category. Its chip is only a warning (on a first
 *  import nearly every row is one), but it cannot be ticked until a category
 *  is picked, so it stays live, in place, with its picker open to that choice. */
export const needsCategory = (row) => row.labels.some((l) => l.key === "uncategorised");

/** A row that cannot be ticked as it stands: any label of block severity, or
 *  no category yet. */
export const isBlocked = (row) => row.labels.some((l) => l.severity === "block") || needsCategory(row);

/** A row nothing can be done about: a label of block severity (already
 *  imported, unreadable, not completed). */
export const isInert = (row) => row.labels.some((l) => l.severity === "block");

/** "2026-10-03" -> "3 Oct"; null (a row that could not be read) -> "". */
export function shortDate(iso) {
  if (!iso) return "";
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTH_NAMES[m - 1].slice(0, 3)}`;
}

/** Whether Confirm would write this row as an entry: ticked, importable, a
 *  spend rather than a transfer, not matched to an entry already there, and
 *  with an amount and a category to write. */
export const willImport = (row) =>
  row.included && !isBlocked(row) && row.kind === "spend" && row.writesAs === "entry" &&
  row.decisions.linkedEntryId == null && row.amountCents != null && row.categoryId != null;

/** Money in Confirm would write: "refund" (a negative entry on its
 *  purchase's line) or "money_back" (an income line), or null. */
export const willReturn = (row) =>
  row.included && !isInert(row) && row.kind === "spend" && row.amountCents != null &&
  (row.writesAs === "refund" || row.writesAs === "money_back") ? row.writesAs : null;

/** What a list of rows can be narrowed by: every day from its first to its
 *  last, the amounts in it (so each step of a slider changes something, however
 *  far apart they are), and its accounts. */
export function filterChoices(rows) {
  const dates = rows.map((r) => r.spentOn).filter(Boolean).sort();
  const days = [];
  for (let t = Date.parse(dates[0]); t <= Date.parse(dates[dates.length - 1]); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
  const amounts = [...new Set(rows.map((r) => r.amountCents).filter((c) => c != null))].sort((a, b) => a - b);
  return { days, amounts, accounts: [...new Set(rows.map((r) => r.account).filter(Boolean))] };
}

/** Whether a row passes every filter that is set. `days` and `amounts` are
 *  [from, to], both included, or null; no accounts means all of them. */
export function matchesFilters(row, { days, amounts, accounts }) {
  const within = (value, range) => !range || (value != null && value >= range[0] && value <= range[1]);
  return within(row.spentOn, days) && within(row.amountCents, amounts) && (accounts.length === 0 || accounts.includes(row.account));
}

/** Whether two dates are a day apart, or a Friday or Saturday and the Monday
 *  after. The same rule pairs transfers in `main/import/transfers.ts`. */
export function withinADay(a, b) {
  const [from, to] = [Date.parse(a), Date.parse(b)].sort((x, y) => x - y);
  const reach = new Date(to).getUTCDay() !== 1 ? 1 : { 5: 3, 6: 2 }[new Date(from).getUTCDay()] || 1;
  return to - from <= reach * 86_400_000;
}

/** Transfers as one line each: the two halves in this upload together, or the
 *  one half here when the other is in another upload. A half whose other side
 *  has not been found is on its own in `lone`. */
export function transferLines(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const done = new Set(), pairs = [], lone = [];
  for (const r of rows) {
    if (done.has(r.id)) continue;
    const m = r.transferMatch;
    if (!m || m.on == null) { lone.push(r); continue; }
    const other = byId.get(m.rowId) || null;
    if (other) done.add(other.id);
    const out = r.direction === "debit";
    pairs.push({
      id: other && !out ? other.id : r.id, amountCents: r.amountCents, whole: !!other,
      from: out ? r.account : m.accountName, to: out ? m.accountName : r.account,
      left: out ? r.spentOn : m.on, arrived: out ? m.on : r.spentOn,
      rows: other ? (out ? [r, other] : [other, r]) : [r],
    });
  }
  return { pairs, lone };
}

/** Whether a row answers a search: by any part of its name, or by its amount
 *  from the first digit, so "36" finds 36.00 and 361.20 but not 12.36. The
 *  sign, currency and thousands commas can be typed or left out. */
export function matchesSearch(row, query) {
  const text = query.trim().toLowerCase();
  if (!text || row.name.toLowerCase().includes(text)) return true;
  const digits = text.replace(/[\s,+\-−]|\p{Sc}/gu, "");
  return /^(\d+\.?\d*|\.\d+)$/.test(digits) && row.amountCents != null &&
    (row.amountCents / 100).toFixed(2).startsWith(digits.startsWith(".") ? `0${digits}` : digits);
}

/**
 * Where every row of the review belongs: { cats, waiting, moneyBack, matched,
 * transfers, leftOut, outside, refused }, newest first, each row in one place
 * and carrying its account's name as `account`.
 *
 * `cats` is every category with the rows going into it (`rows`), the waiting
 * ones the server thinks are its (`probable`, which are in `waiting` too), and
 * what the month will have spent on it: beforeCents, afterCents, plannedCents,
 * and `over`, when these rows are what takes it past its plan or further past.
 *
 * `aside` is the ids of rows taken out of a category just now. They wait for
 * another one, and are not offered back as probable. Any other row unticked by
 * hand is one that was left out.
 */
export function sortReview(review, aside = new Set()) {
  const rows = review.accounts
    .flatMap((a) => a.rows.map((r) => ({ ...r, account: a.account.name })))
    .sort((a, b) => (b.spentOn || "").localeCompare(a.spentOn || ""));
  const out = { waiting: [], moneyBack: [], matched: [], transfers: [], leftOut: [], outside: [], refused: [] };
  const placed = new Map();
  for (const r of rows) {
    const back = willReturn(r);
    if (isInert(r)) out.refused.push(r);
    else if (r.decisions.linkedEntryId != null) out.matched.push(r);
    else if (r.kind === "transfer") out.transfers.push(r);
    else if (willImport(r) || (back === "refund" && r.categoryId != null)) placed.set(r.categoryId, [...(placed.get(r.categoryId) || []), r]);
    else if (back) out.moneyBack.push(r);
    else if (aside.has(r.id)) out.waiting.push(r);
    else if (r.decisions.included === false) out.leftOut.push(r);
    else if (r.labels.some((l) => l.key === "out_of_month")) out.outside.push(r);
    else out.waiting.push(r);
  }
  // A row can only be placed where it can be seen, so a category the review
  // did not list still gets a page.
  const known = new Set(review.categories.map((c) => c.id));
  const missing = [...placed.keys()].filter((id) => !known.has(id))
    .map((id) => ({ id, name: review.plan.find((p) => p.categoryId === id)?.name || "Another category", groupId: "missing", groupName: "Other", inMonth: false }));
  const cats = [...review.categories, ...missing].map((c) => {
    const mine = placed.get(c.id) || [];
    const line = review.plan.find((p) => p.categoryId === c.id);
    const plannedCents = line ? line.plannedCents : 0, beforeCents = line ? line.actualCents : 0;
    const added = mine.reduce((n, r) => n + (r.direction === "credit" ? -r.amountCents : r.amountCents), 0);
    return {
      ...c, plannedCents, beforeCents, afterCents: beforeCents + added,
      over: added > 0 && beforeCents + added > plannedCents,
      rows: mine, probable: out.waiting.filter((r) => r.categoryId === c.id && !aside.has(r.id)),
    };
  });
  return { cats, ...out };
}

/**
 * What Confirm would do, worked out from the review as it stands:
 * { count, totalCents, linked, learnt, over }. `learnt` is the unticked
 * rows that will teach the classifier without becoming entries; which rows
 * those are is the server's call (row.teaches), not worked out here.
 *
 * `over` is "Over plan after import": per category the ticked rows land in,
 * what the month has spent so far plus those rows, against what was planned.
 * A category with no plan line this month is planned at nothing, so all of it
 * is over (Confirm creates the line at £0). Only categories that go over are
 * listed, worst first, as { categoryId, name, overCents }.
 */
export function importOutcome(review) {
  let count = 0, totalCents = 0, linked = 0, learnt = 0;
  let refunds = 0, refundCents = 0, moneyBack = 0, moneyBackCents = 0;
  const added = new Map();
  for (const a of review.accounts) {
    for (const r of a.rows) {
      // A matched row needs no category of its own (the entry has one), so
      // only a hard block keeps it out.
      if (r.decisions.linkedEntryId != null && !isInert(r)) linked += 1;
      if (r.teaches) learnt += 1;
      const back = willReturn(r);
      if (back === "refund") {
        refunds += 1;
        refundCents += r.amountCents;
        // A refund nets against its purchase's line, so it takes off what
        // that line goes over by.
        if (r.categoryId != null) added.set(r.categoryId, (added.get(r.categoryId) || 0) - r.amountCents);
      } else if (back === "money_back") {
        moneyBack += 1;
        moneyBackCents += r.amountCents;
      }
      if (!willImport(r)) continue;
      count += 1;
      totalCents += r.amountCents;
      added.set(r.categoryId, (added.get(r.categoryId) || 0) + r.amountCents);
    }
  }
  const over = [];
  for (const [categoryId, cents] of added) {
    const line = review.plan.find((p) => p.categoryId === categoryId);
    const cat = review.categories.find((c) => c.id === categoryId);
    const overCents = (line ? line.actualCents : 0) + cents - (line ? line.plannedCents : 0);
    if (overCents > 0) over.push({ categoryId, name: line ? line.name : cat ? cat.name : "Uncategorised", overCents });
  }
  over.sort((a, b) => b.overCents - a.overCents);
  return { count, totalCents, linked, learnt, refunds, refundCents, moneyBack, moneyBackCents, over };
}

/** The toast after Confirm, from what it did: "Imported 3 entries · £75.10,
 *  1 refund · £50.00, £3.00 money back, 1 matched, 2 learnt." With nothing
 *  written but rows learnt from, only "Learnt 2 categories." `money`
 *  formats pence. */
export function confirmReceipt(res, money) {
  const learnt = res.learnt || 0;
  const refunds = res.refunds || 0, moneyBack = res.moneyBack || 0;
  if (res.entries === 0 && !res.linked && !refunds && !moneyBack && learnt > 0) return `Learnt ${learnt} ${learnt === 1 ? "category" : "categories"}.`;
  const parts = [];
  if (res.entries || (!refunds && !moneyBack)) parts.push(`Imported ${res.entries} ${res.entries === 1 ? "entry" : "entries"} · ${money(res.totalCents)}`);
  if (refunds) parts.push(`${refunds} ${refunds === 1 ? "refund" : "refunds"} · ${money(res.refundCents)}`);
  if (moneyBack) parts.push(`${money(res.moneyBackCents)} money back`);
  if (res.linked) parts.push(`${res.linked} matched`);
  if (res.linesCreated) parts.push(`${res.linesCreated} new plan ${res.linesCreated === 1 ? "line" : "lines"}`);
  if (learnt) parts.push(`${learnt} learnt`);
  return `${parts.join(", ")}.`;
}

/* ---- refund notes, for the month view ------------------------------------
   Money is DOLLARS here, as the month tree carries it. */

const monthName = (key) => MONTH_NAMES[Number(key.slice(5, 7)) - 1];

/** Under a purchase: what came back for it. "£50.00 returned 11 Sep", and
 *  for a refund that landed after its month, "£30.00 returned 2 Oct, as
 *  money back in October". '' when nothing has. `money` formats dollars. */
export function returnsNote(entry, monthKey, money) {
  if (!entry.returns || entry.returns.length === 0) return "";
  return entry.returns.map((r) => {
    const when = r.spent_on ? ` ${shortDate(r.spent_on)}` : "";
    const later = r.month !== monthKey ? `, as money back in ${monthName(r.month)}` : "";
    return `${money(r.amount)} returned${when}${later}`;
  }).join(" · ");
}

/** Under a refund: "Refund of H&M, 5 Sep". */
export function refundOfNote(entry) {
  return entry.refundOf ? `Refund of ${entry.refundOf.name || "a purchase"}, ${shortDate(entry.refundOf.spent_on)}` : "Refund";
}

/** Under a money-back income line: "Money back for H&M, 5 Sep (September's
 *  budget) · arrived 2 Oct", or for money in with no purchase, "Money back ·
 *  arrived 25 Sep". */
export function moneyBackNote(income) {
  const parts = [income.refundOf
    ? `Money back for ${income.refundOf.name || "a purchase"}, ${shortDate(income.refundOf.spent_on)} (${monthName(income.refundOf.month)}'s budget)`
    : "Money back"];
  if (income.receivedOn) parts.push(`arrived ${shortDate(income.receivedOn)}`);
  return parts.join(" · ");
}
