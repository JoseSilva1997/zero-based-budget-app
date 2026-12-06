/* ============================================================
   The month bar. One object for the whole month's money.

   The track starts hollow and allocating fills it. Every fill starts at the
   track's left edge and they sit one inside another: solid accent is money
   that actually moved, the half-strength pill it sits inside is money that
   has a job on paper but has not gone yet, and bare track past the end of
   that pill is money with no job. One hue at two weights, and no fill carries
   an edge: the only line is the track's own outline, running unbroken around
   the whole bar so the stretch with nothing behind it reads hollow. Solid
   inside the plan, plan inside the track, so both failure states are the same
   visual event at two scales: something sticking out past what should contain
   it. That is why nothing here is green - finishing is marked by the track
   filling up, not by a colour arriving.

   Nothing here is amber either. The unallocated remainder is bare track, not
   a warning wash: an empty vessel already reads as one that wants filling,
   and it leaves the page's loudest colour to the breach alone.
   ============================================================ */
import { Avatar, Icons } from './ui/index.js';
import { barGeometry, barRegions, cx, fmt, monthActual, monthAllocated, monthIncome, monthUnallocated } from './lib/index.js';

/* Flat paints are gradients too, so every entry in the table below arrives
   as a background-image and leaves .bar-region's own --board backing intact
   underneath. That is what lets the fills stack: --bar-plan is a 20% wash,
   and a stack of translucent pills would show the breach red through the
   plan. */
const flat = (c) => `linear-gradient(var(${c}), var(${c}))`;

/* barRegions emits 'spent', 'allocated', 'overspent', 'gap' and 'beyond'.
   There is no 'overAllocated' region: over-allocation is a plan fact (see
   below), not a region key, and paints through 'beyond' like an overspend
   does.

   'gap' is deliberately absent from this table. It is real geometry -
   barRegions computes and returns it, and the tests hold it to tiling - but it
   is the money with no job yet, which is said by leaving the track bare rather
   than by painting anything at all. A key with no entry here renders nothing;
   see the filter in the map below. */
const PAINT = {
  spent: flat("--accent"),
  allocated: flat("--bar-plan"),
  overspent: flat("--breach-fill"),
  beyond: flat("--breach-fill"),
};

/* Paint order, longest pill first, so the shorter one lands on top: the
   breach behind everything with only its overhang showing, then the plan,
   then the solid spend nested inside it.

   barRegions returns tiled left-to-right spans, which is what makes the
   geometry provable and what the tests hold it to, but tiled spans are the
   wrong thing to *draw*: rendered as pills, every pair of neighbours gets two
   facing semicircular caps with a crescent of bare track between them, and the
   bar reads as interrupted rather than as one thing inside another. Only the
   `to` of each span is used here, as that pill's extent from zero, which is
   why a fill ending short of the one behind it means money still contained and
   a fill whose end pokes out from behind means the failure. */
const STACK = ["beyond", "overspent", "allocated", "spent"];

/* One of the three figures above the bar: a dot and its name with an aside or
   an action at the right, the amount, and a foot saying what it means or
   holding the card's own buttons. All three cards share the one shape, so the
   three amounts sit on one line and read as peers. */
function Kpi({ dot, label, action, aside, value, valueClass, currency, tone, foot, children }) {
  return (
    <div className={cx("kpi", tone && `is-${tone}`)}>
      <div className="kpi-head">
        <span className="kpi-label"><span className={cx("kpi-dot", dot)} />{label}</span>
        {action}
        {aside && <span className="kpi-aside num">{aside}</span>}
      </div>
      <div className="kpi-value num">
        <span className={valueClass}>{fmt(currency, value)}</span>
      </div>
      <div className="kpi-sub">{children}{foot}</div>
    </div>
  );
}

/* A share as a whole percentage, except that a real but tiny share says "<1"
   rather than rounding to a 0 that reads as nothing at all. */
const share = (part, whole) => {
  const p = (part / whole) * 100;
  return p > 0 && p < 1 ? "<1" : String(Math.round(p));
};

/* Income, allocation and spending, each against the one before it. 'left' is
   the income with no job yet; below zero the plan has outgrown it.

   The Allocated card is the zero-based question, "what is left to give a job
   to", and it answers in plain words with no colour, whatever the answer is:
   money left to assign is ordinary (the month bar draws it hollow), and a
   fully assigned month is the resting success, which gets no colour either.
   The one state that earns a hue is the failure, a plan bigger than the
   income. Before any income is in there is nothing for the plan to be bigger
   than yet, so a month copied ahead of payday says what is planned and waits
   instead of opening the month in red. */
function Kpis({ mo, members = [], currency, income, alloc, actual, left, over, overspent, onIncome, onSpend, onUpload }) {
  const hasIncome = income > 0;
  const state = !hasIncome ? (alloc > 0 ? "waiting" : "empty")
    : over ? "over"
    : left < 0.005 ? "assigned"
    : "open";
  return (
    <div className="kpi-grid">
      <Kpi dot="is-income" label="Total Income" valueClass="kpi-income" value={income} currency={currency}
        action={<button type="button" className="btn btn-sm kpi-add" onClick={onIncome} aria-label="Add income" title="Add income"><Icons.plus size={14} /><span className="kpi-btn-label">Add income</span></button>}>
        {mo.incomes.length > 0 && (
          <span className="kpi-sources">
            {mo.incomes.map((inc) => {
              const m = members.find((x) => x.id === inc.memberId) || members[0];
              return (
                <span key={inc.id} className="kpi-source" title={`${m ? m.name : "Income"}${inc.label ? ` · ${inc.label}` : ""} · ${fmt(currency, inc.amount)}`}>
                  <Avatar member={m} size={22} />
                </span>
              );
            })}
          </span>
        )}
      </Kpi>
      <Kpi dot="is-allocated" label="Allocated" value={alloc} currency={currency} tone={state === "over" ? "over" : null}
        aside={hasIncome ? <span className={cx("kpi-chip", state === "over" && "is-over")}>{share(alloc, income)}% assigned</span> : null}>
        {state === "over" && <span className="kpi-over num"><Icons.info size={13} />{fmt(currency, -left)} over income</span>}
        {state === "assigned" && <span className="kpi-note"><Icons.check size={13} />Fully assigned</span>}
        {state === "open" && <span className="kpi-note num"><strong>{fmt(currency, left)}</strong> left to assign</span>}
        {state === "waiting" && <span className="kpi-note num"><strong>{fmt(currency, alloc)}</strong> planned, waiting for income</span>}
      </Kpi>
      <Kpi dot="is-spent" label="Actual Spent" value={actual} currency={currency}
        aside={overspent
          ? <span className="kpi-chip is-over">{fmt(currency, actual - alloc)} over plan</span>
          : alloc > 0 ? <span className="kpi-chip">{share(actual, alloc)}% of plan</span> : null}
        foot={
          <span className="kpi-actions">
            <button type="button" className="btn btn-sm kpi-add" onClick={onSpend} aria-label="Add spend" title="Log spending in this month"><Icons.plus size={14} /><span className="kpi-btn-label">Add spend</span></button>
            {onUpload && (
              <button type="button" className="btn btn-sm kpi-add" onClick={onUpload} aria-label="Import" title="Import a bank statement into this month">
                <Icons.upload size={14} /><span className="kpi-btn-label">Import</span>
              </button>
            )}
          </span>
        } />
    </div>
  );
}

function MonthBar({ mo, members, currency, onIncome, onSpend, onUpload }) {
  const income = monthIncome(mo), alloc = monthAllocated(mo), actual = monthActual(mo);
  const unalloc = monthUnallocated(mo);
  const g = barGeometry(income, alloc, actual);

  const kpis = (
    <Kpis mo={mo} members={members} currency={currency} income={income} alloc={alloc} actual={actual} left={unalloc}
      over={!g.empty && g.overAllocated} overspent={!g.empty && g.overspent} onIncome={onIncome} onSpend={onSpend} onUpload={onUpload} />
  );

  /* No income yet: the track stays hollow, whatever is already planned. A
     plan with no income under it is a month waiting for payday, not a month
     over budget, so nothing is drawn against it until the income arrives. */
  if (g.empty || income <= 0) {
    return (
      <section className="bar-block kpi-section" aria-label="Month summary">
        {kpis}
        <div>
          <div className="bar-track" />
          <div className="bar-note">
            {alloc > 0
              ? <>Add this month's income to cover the <span className="num">{fmt(currency, alloc)}</span> already planned.</>
              : "Add this month's income to start allocating."}
          </div>
        </div>
      </section>
    );
  }

  const regions = barRegions(g);
  /* g.overAllocated is a plan fact (the allocation exceeds income): it drives
     the allocated figure's tile and its line. The 'beyond' region is a rendering
     fact (something extends past the income mark, from allocation or
     spending or both): it drives the mark. A month can still have money to
     allocate while having overspent past its income, so these two must never
     be conflated: that month shows the mark and still says "left to
     allocate". */
  const hasBeyond = regions.some((r) => r.key === "beyond");
  /* Where the red begins: at the end of the plan when spending passes it,
     otherwise at the income mark. The fills that reach it end squarely there,
     with a gap before the red. Red from the very start needs neither. */
  const breach = regions.find((r) => r.key === "overspent") || regions.find((r) => r.key === "beyond");
  const cutAt = breach && breach.from > g.epsX ? breach.from : null;
  const isCut = (r) => cutAt != null && (r.key === "spent" || r.key === "allocated") && r.to >= cutAt - g.epsX;
  /* Concentric pills, all anchored at the track's left edge; see STACK. A
     key with no PAINT entry (that is 'gap') drops out here. */
  const byKey = new Map(regions.map((r) => [r.key, r]));
  const rendered = STACK.filter((key) => PAINT[key] && byKey.has(key));

  /* The figures above the bar say everything the bar says, so announcing
     the bar as well would just duplicate. MiniBar is role="img" because it
     stands alone; this one does not. */
  return (
    <section className="bar-block kpi-section" aria-label="Month summary">
      {kpis}
      <div>
        <div className="bar-head">
          <span>Budget pacing</span>
          <span className="bar-keys">
            <span><span className="bar-dot bar-dot-spent" />Spent</span>
            <span><span className="bar-dot bar-dot-allocated" />Allocated</span>
            {(g.overspent || hasBeyond) && <span><span className="bar-dot bar-dot-over" />Over</span>}
          </span>
        </div>

        {/* Width is animated rather than transform: scaleX(), which would be the
            cheaper transition: scaleX stretches each pill's semicircular caps
            into ellipses, and those caps are what carry the nesting. The track is
            contain: layout paint so the animation stays cheap anyway. */}
        <div className="bar-wrap" aria-hidden="true">
          <div className="bar-track">
            <div className="bar-inner">
              {/* Both of these are inline because neither is knowable to CSS. The
                  width is the pill's extent from zero, a percentage only
                  barGeometry knows. The paint is the region's entry in PAINT,
                  looked up by a key not known until the regions are computed, and
                  it must stay a background-IMAGE rather than a class because
                  .bar-region carries the track colour as its background-COLOUR and
                  that backing is what lets the pills stack.
                  tests/bar-electron.cjs reads both back off the DOM to prove the
                  stack order. */}
              {rendered.map((key) => (
                <div key={key} className={cx("bar-region", isCut(byKey.get(key)) && "is-cut")}
                  style={{
                    width: `${byKey.get(key).to * 100}%`,
                    backgroundImage: PAINT[key],
                  }} />
              ))}
              {/* The rule: crosses the track at 1px, carries precision (exactly
                  where income falls against the fills), clipped by the track
                  like the fills are. Low contrast against some fills is
                  deliberate here; see .bar-mark-tick below for the part that
                  has to be seen. */}
              {cutAt != null && <div className="bar-cut" style={{ left: `${cutAt * 100}%` }} />}
              {/* Not drawn where the gap already marks the spot. */}
              {hasBeyond && (cutAt == null || Math.abs(cutAt - g.incomeX) > g.epsX)
                && <div className="bar-mark-rule" style={{ left: `${g.incomeX * 100}%` }} />}
            </div>
          </div>
          {/* The tick: a sibling of the track, so its overhang is not clipped
              by .bar-track's overflow: hidden. It sits on --board, where
              --rule-strong actually has contrast, and is what makes the mark
              legible; see the 'mark on board' check in tests/tokens-electron.cjs. */}
          {hasBeyond && (
            <div className="bar-tick-lane">
              <div className="bar-mark-tick" style={{ left: `${g.incomeX * 100}%` }} />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export { MonthBar };
