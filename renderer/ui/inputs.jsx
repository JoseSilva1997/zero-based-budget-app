/* ============================================================
   The editable primitives: an amount, an entry's date, and a name.

   All three are borderless and look like plain text until they are engaged,
   all three commit on blur and on Enter, and all three abandon on Escape.
   That agreement is the whole point of them being one file: a household
   learns the behaviour once and it holds in every cell of the budget.
   ============================================================ */
import { useState, useEffect, useRef } from 'react';
import { cx, entryDayLabel, evalMoney, fmt, isExpr, parseEntryDay, parseMoney, stepEntryDate } from '../lib/index.js';

/* ---- column-wise keyboard navigation ------------------------------------
   Budgeting is a column of numbers, so Enter should behave the way it does in
   a spreadsheet: commit and drop to the same field one row down (Shift+Enter
   goes back up). Fields opt in with a `col` name; document order is row order.
   Returns false at the ends of a column so the caller can just blur. */
function focusInColumn(el, dir) {
  const col = el && el.getAttribute("data-col");
  if (!col) return false;
  // Every column lives inside the scrolling main pane, so search that rather
  // than the whole document on each keystroke. Same elements, same order.
  const root = el.closest("main") || document;
  const all = Array.from(root.querySelectorAll(`[data-col="${CSS.escape(col)}"]`))
    .filter((n) => !n.disabled && n.offsetParent !== null);
  const i = all.indexOf(el);
  if (i === -1) return false;
  const next = all[i + dir];
  if (!next) return false;
  next.focus();
  if (typeof next.select === "function") next.select();
  return true;
}

/* ---- the chip above a field ---------------------------------------------
   Either the arithmetic preview of a sum being typed ("= $52.50") or the
   reason a value was refused. Same box in both cases - same corner, same
   offset, same shadow - so a field does not appear to change shape when a sum
   turns out to be unreadable.

   A preview holds a figure and takes the figure face; a refusal holds a
   sentence and does not. `tight` is for the two amount fields that sit in a
   32px row rather than a budget column.

   It is a component and not just a class because three fields draw it and
   only one of them is MoneyInput: the entry tray and quick entry both run
   their own amount input and would otherwise each spell the chip out. */
function FieldChip({ error = false, tight = false, children, ...rest }) {
  return (
    <span className={cx("field-chip", error ? "is-error" : "num", tight && "field-chip-tight")} {...rest}>
      {children}
    </span>
  );
}

/* ---- money input -------------------------------------------------------- */
/* `placeholder` defaults to null rather than "0.00" so it can pick up the
   household's currency: an unset row now reads "$0.00" and lines up with the
   filled rows above it instead of sitting a symbol's width to their right. */
function MoneyInput({ value, onCommit, currency = "$", className = "", placeholder = null, autoFocus, col, label }) {
  const [txt, setTxt] = useState("");
  const [editing, setEditing] = useState(false);
  // The reason the last commit was refused, or null. Held in state rather than
  // recomputed on every keystroke so a half-typed sum isn't scolded as you type.
  const [invalid, setInvalid] = useState(null);
  const ref = useRef(null);
  const noteId = useRef(`minput-note-${Math.random().toString(36).slice(2, 9)}`).current;
  // Enter commits and then moves focus, which fires blur on the way out. The
  // latch keeps that from writing the same value twice.
  const done = useRef(false);
  useEffect(() => { if (autoFocus && ref.current) ref.current.focus(); }, [autoFocus]);
  /* The currency symbol is part of the value at rest, not a span pinned to the
     left edge: in a 150px right-aligned column that would strand "$" ninety
     pixels from its own amount. While the field is being edited it drops away,
     because what is typed there is a number (or a sum, "40+12.50") and not a
     price. */
  const display = editing ? txt : (value === 0 || value == null ? "" : `${currency}${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const preview = editing && !invalid && isExpr(txt) ? evalMoney(txt) : null;
  // Returns whether the value went in: a refused commit keeps the field open,
  // holding what was typed, so the fix is one keystroke away rather than a retype.
  const commit = () => {
    if (done.current) return true;
    const r = parseMoney(txt);
    if (!r.ok) { setInvalid(r.reason); return false; }
    done.current = true;
    setInvalid(null);
    setEditing(false);
    onCommit(r.value);
    return true;
  };
  return (
    <div className="field-wrap">
      <input ref={ref} className={cx("minput", className, invalid && "is-invalid")} inputMode="text"
        data-col={col} aria-label={label}
        aria-invalid={invalid ? true : undefined} aria-describedby={invalid ? noteId : undefined}
        value={display} placeholder={placeholder ?? `${currency}0.00`}
        // Coming back to a refused value must not wipe it, so only a clean field reloads from store.
        onFocus={(e) => { done.current = false; setEditing(true); if (!invalid) setTxt(value ? String(value) : ""); requestAnimationFrame(() => { const el = e.target; const end = el.value.length; el.setSelectionRange(end, end); }); }}
        onChange={(e) => { const v = e.target.value; setTxt(v); if (invalid && parseMoney(v).ok) setInvalid(null); }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            // Nothing was stored, so don't march the user down the column away from it.
            if (!commit()) return;
            if (!focusInColumn(e.target, e.shiftKey ? -1 : 1)) e.target.blur();
          }
          if (e.key === "Escape") { done.current = true; setInvalid(null); setEditing(false); e.target.blur(); }
        }} />
      {invalid ? (
        <FieldChip error id={noteId} role="alert">{invalid}</FieldChip>
      ) : preview !== null && (
        <FieldChip>= {fmt(currency, preview)}</FieldChip>
      )}
    </div>
  );
}

/* ---- entry-date editor ---------------------------------------------------
   A month takes dates from the 1st of the month before to its own last day
   (its budget is made on the last Friday of the month before). The field
   holds a full "YYYY-MM-DD" and shows the day alone in the month itself, or
   "30 Oct" in the month before ('withMonth' always shows the month). Typing a day keeps the month the date is in;
   a month can follow it ("30 oct", "30/10"). The arrows step a day at a time,
   across into the month before and back, held inside that range.

   'onCommit' is called only when the date changed, so touching the field
   never writes. 'onEnter' makes Enter submit rather than just blur, and
   receives the date directly: the commit that goes with it only lands in
   state after this keystroke. */
function DayField({ date, monthId, onCommit, onEnter, inputRef, autoFocus = false, title = "Date spent", tray = false, withMonth = false }) {
  const label = entryDayLabel(date, monthId, withMonth);
  const [txt, setTxt] = useState(label);
  // The date the arrows reached: its label alone can't say which month a bare
  // day is in once a step has crossed between the two.
  const [stepped, setStepped] = useState(null);
  const done = useRef(false);
  useEffect(() => { setTxt(label); setStepped(null); }, [label]);
  const shown = stepped || date;
  // Text that can't be read, or that is still the label, keeps the date as it
  // is: an existing entry outside the range is never moved by a touch.
  const parsed = () => (txt === entryDayLabel(shown, monthId, withMonth) ? shown : parseEntryDay(txt, monthId, shown) || date);
  const resolve = () => {
    const v = parsed();
    setStepped(null);
    setTxt(entryDayLabel(v, monthId, withMonth));
    return v;
  };
  const commit = () => {
    const v = resolve();
    if (v !== date) onCommit(v);
    return v;
  };
  // Arrows nudge the shown value only; like typing, it commits on blur/Enter -
  // so holding an arrow on an existing entry is not one database write per step.
  const step = (delta) => {
    const v = stepEntryDate(monthId, parsed(), delta);
    setStepped(v);
    setTxt(entryDayLabel(v, monthId, withMonth));
  };
  return (
    <input ref={inputRef} autoFocus={autoFocus} className={cx("minput num day", tray && "tray")} value={txt} inputMode="numeric" title={title} aria-label={title}
      onChange={(e) => setTxt(e.target.value.replace(/[^0-9a-zA-Z /.-]/g, "").slice(0, 10))}
      onFocus={(e) => { done.current = false; e.target.select(); }}
      onBlur={() => { if (!done.current) commit(); done.current = false; }}
      onKeyDown={(e) => {
        // Enter and Escape have already settled the field, so the blur that
        // follows them must not commit again from this render's stale text.
        if (e.key === "Enter") {
          const v = commit();
          if (onEnter) onEnter(v); else { done.current = true; e.target.blur(); }
        }
        if (e.key === "Escape") { done.current = true; setStepped(null); setTxt(label); e.target.blur(); }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault(); // otherwise the caret jumps to one end of the field
          step(e.key === "ArrowUp" ? 1 : -1);
        }
      }} />
  );
}

/* ---- text input (inline rename) ---------------------------------------- */
/* 'allowEmpty' is for genuinely optional text (an entry's note): without it a
   cleared field snaps back to its old value, so the field can never be emptied. */
/* No `style` prop on any of the three fields in this file: static rules belong
   in a class. Inline styling is reserved for values only known at runtime,
   which is what Avatar's own style is (its size prop and its member's colour). */
function TextInline({ value, onCommit, className = "", placeholder = "", col, label, allowEmpty = false, disabled, maxLength, autosize = false }) {
  const [txt, setTxt] = useState(value);
  useEffect(() => { setTxt(value); }, [value]);
  const field = (
    <input className={`tinput ${className}`} value={txt} placeholder={placeholder}
      data-col={col} aria-label={label} disabled={disabled} maxLength={maxLength}
      onChange={(e) => setTxt(e.target.value)}
      onBlur={() => onCommit(allowEmpty ? txt.trim() : txt.trim() || value)}
      onKeyDown={(e) => {
        // Blur commits, so moving focus is enough - no explicit commit here.
        if (e.key === "Enter") {
          e.preventDefault();
          if (!focusInColumn(e.target, e.shiftKey ? -1 : 1)) e.target.blur();
        }
        if (e.key === "Escape") { setTxt(value); e.target.blur(); }
      }} />
  );
  if (!autosize) return field;
  /* As wide as its text: a hidden copy of the text, set in the same classes,
     gives the shared grid cell its width, and the field fills the cell. It
     shrinks again when the room runs out (see .autosize in controls.css). */
  return (
    <span className="autosize">
      <span className={`tinput autosize-ghost ${className}`} aria-hidden="true">{txt || placeholder}</span>
      {field}
    </span>
  );
}

/* A range picked with two handles on one track. `stops` are the values a handle
   can rest on, in order, spaced evenly whatever their size. `value` is
   [from, to], or null for all of it, which is also what it reports when both
   handles are at the ends. Two native range inputs, so each handle has the
   keyboard and a name of its own; pressing the track moves the nearer one. */
function RangeSlider({ label, names, stops, value, format, onChange }) {
  const last = stops.length - 1;
  const first = value ? stops.findIndex((s) => s >= value[0]) : 0;
  const lo = first < 0 ? last : first;
  const hi = value ? Math.max(lo, stops.findLastIndex((s) => s <= value[1])) : last;
  const set = (a, b) => onChange(a === 0 && b === last ? null : [stops[a], stops[b]]);
  const setLo = (i) => set(Math.min(i, hi), hi);
  const setHi = (i) => set(lo, Math.max(i, lo));
  const onTrack = (e) => {
    if (e.target !== e.currentTarget) return;
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(Math.min(1, Math.max(0, (e.clientX - box.left - 12) / (box.width - 24))) * last);
    if (i < lo || (i <= hi && i - lo < hi - i)) setLo(i); else setHi(i);
  };
  const handle = (name, i, move, onTop) => (
    <input type="range" className={cx("range-handle", onTop && "is-top")} min={0} max={last} step={1} value={i}
      aria-label={name} aria-valuetext={format(stops[i])} onChange={(e) => move(Number(e.target.value))} />
  );
  return (
    <div className="range" role="group" aria-label={label}>
      <div className="range-head">
        <span>{label}</span>
        <span className="num range-value">{lo === hi ? format(stops[lo]) : `${format(stops[lo])} – ${format(stops[hi])}`}</span>
      </div>
      <div className="range-track" style={{ "--from": lo / last, "--to": hi / last }} onClick={onTrack}>
        {/* Where the handles meet, the one with room to move is on top. */}
        {handle(names[0], lo, setLo, lo > last / 2)}
        {handle(names[1], hi, setHi, false)}
      </div>
    </div>
  );
}

export { MoneyInput, DayField, TextInline, FieldChip, RangeSlider };
