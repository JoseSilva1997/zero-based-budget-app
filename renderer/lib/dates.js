/* ============================================================
   Month-id and entry-date helpers. A month id is a "YYYY-MM" string; an
   actual entry's date is a full "YYYY-MM-DD" (its 'spent_on'). Pure, no React.
   ============================================================ */

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function monthLabel(id) {
  const [y, m] = id.split("-").map(Number);
  return { mo: MONTH_NAMES[m - 1], yr: String(y), short: `${MONTH_NAMES[m - 1].slice(0, 3)} ${y}` };
}

export function prevMonthId(id) {
  let [y, m] = id.split("-").map(Number);
  m -= 1;
  if (m < 1) { m = 12; y -= 1; }
  return `${y}-${String(m).padStart(2, "0")}`;
}

export function nextMonthId(id) {
  let [y, m] = id.split("-").map(Number);
  m += 1;
  if (m > 12) { m = 1; y += 1; }
  return `${y}-${String(m).padStart(2, "0")}`;
}

/** Number of days in a "YYYY-MM" month (day 0 of the next month). */
export function daysInMonth(monthId) {
  const [y, m] = String(monthId).split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return 28;
  return new Date(y, m, 0).getDate();
}

/* ---- entry dates -------------------------------------------------------
   A month's budget is made on the last Friday of the month before, so a month
   takes entries dated anywhere in that month as well as its own: November
   takes 1 October to 30 November, and January takes December of the year
   before. An entry keeps its full date, so one in the month before keeps its
   month and year through every edit. */

const pad2 = (n) => String(n).padStart(2, "0");
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const monthNumber = (monthId) => Number(monthId.slice(5, 7));

/** The date itself when it is a "YYYY-MM-DD" naming a real day, else null. */
function validIso(iso) {
  const m = ISO_DATE.exec(String(iso || ""));
  if (!m) return null;
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(`${m[1]}-${m[2]}`) ? m[0] : null;
}

/** The first and last dates a month takes: the 1st of the month before to
 *  the last day of the month itself. */
export function entryDateRange(monthId) {
  return { first: `${prevMonthId(monthId)}-01`, last: `${monthId}-${pad2(daysInMonth(monthId))}` };
}

/** An entry's full date: its 'spent_on', or failing that its "M/DD" read in
 *  this month or the month before, whichever has that number. A date outside
 *  the range is read as it is, since nothing rewrites an existing entry. No
 *  date at all reads as the last day of the month. */
export function entryDate(entry, monthId) {
  const stored = validIso(entry && entry.spent_on);
  if (stored) return stored;
  const [m, d] = String((entry && entry.date) || "").split("/").map(Number);
  const key = [monthId, prevMonthId(monthId)].find((k) => monthNumber(k) === m);
  if (key && Number.isInteger(d) && d >= 1 && d <= daysInMonth(key)) return `${key}-${pad2(d)}`;
  return entryDateRange(monthId).last;
}

/** A date held inside the range the month takes (invalid -> its last day). */
export function clampEntryDate(monthId, iso) {
  const { first, last } = entryDateRange(monthId);
  const v = validIso(iso);
  if (!v) return last;
  return v < first ? first : v > last ? last : v;
}

/** A date moved by 'delta' days, held inside the month's range: a step down
 *  from the 1st reaches the last day of the month before. */
export function stepEntryDate(monthId, iso, delta) {
  const [y, m, d] = clampEntryDate(monthId, iso).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return clampEntryDate(monthId, `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`);
}

/** How an entry's date reads in its month: the day alone in the month itself
 *  ("5"), the day and the month otherwise ("30 Oct"). 'withMonth' always adds
 *  the month. */
export function entryDayLabel(iso, monthId, withMonth = false) {
  const v = validIso(iso);
  if (!v) return "";
  const d = Number(v.slice(8));
  return !withMonth && v.slice(0, 7) === monthId ? String(d) : `${d} ${MONTH_NAMES[monthNumber(v) - 1].slice(0, 3)}`;
}

/** What was typed in a day field, as a date. A day alone keeps the month
 *  'current' is in. A month may follow it, by name or number ("30 oct",
 *  "30/10"), but only this month or the month before. The day is clamped to
 *  its month. null when it can't be read. */
export function parseEntryDay(text, monthId, current) {
  const m = /^\s*(\d{1,2})\s*(?:[\s/.-]\s*([a-z]+|\d{1,2}))?\s*$/i.exec(String(text || ""));
  if (!m) return null;
  const candidates = [monthId, prevMonthId(monthId)];
  let key;
  if (m[2] === undefined) {
    key = clampEntryDate(monthId, current).slice(0, 7);
  } else if (/^\d+$/.test(m[2])) {
    key = candidates.find((k) => monthNumber(k) === Number(m[2]));
  } else {
    const word = m[2].toLowerCase();
    key = candidates.find((k) => MONTH_NAMES[monthNumber(k) - 1].toLowerCase().startsWith(word));
  }
  if (!key) return null;
  return `${key}-${pad2(Math.max(1, Math.min(daysInMonth(key), Number(m[1]))))}`;
}
