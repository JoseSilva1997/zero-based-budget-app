/* ============================================================
   A date picked from a calendar, shown as day and short month ("28 Nov"),
   the way Month Budget shows its dates everywhere else.

   The native date field always prints the year and the locale's order
   ("28/11/2026"), so it stays out of sight under a button that shows the
   date; the button opens the field's own calendar, which keeps to min and
   max. Clearing the date in the calendar changes nothing: the date shown is
   always the date held.

   The hidden field carries data-date-pick={label}, so a test can set it the
   way the calendar would.
   ============================================================ */
import { useRef } from 'react';
import { cx, shortDate } from '../lib/index.js';

function DatePick({ label, value, min, max, onPick, disabled = false, invalid = false, describedBy }) {
  const input = useRef(null);
  return (
    <span className="date-pick">
      <button type="button" className={cx("btn btn-sm date-pick-btn", invalid && "is-invalid")}
        aria-label={`${label} ${shortDate(value)}`} title={label} disabled={disabled}
        aria-invalid={invalid || undefined} aria-describedby={describedBy}
        onClick={() => { try { input.current.showPicker(); } catch { input.current.focus(); } }}>
        {shortDate(value)}
      </button>
      <input ref={input} type="date" className="date-pick-input" tabIndex={-1} aria-hidden="true" data-date-pick={label}
        disabled={disabled} value={value} min={min} max={max}
        onChange={(e) => { if (e.target.value) onPick(e.target.value); }} />
    </span>
  );
}

export { DatePick };
