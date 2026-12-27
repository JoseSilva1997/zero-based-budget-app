/* ============================================================
   The import review: the second step of Upload transactions, driven by the
   household's own categories rather than by the statement.

   A rail lists every category; the page beside it is one of them, asking a
   single question: are these its transactions, and are any of the ones still
   waiting its too? A tick puts a transaction in the category, and that is the
   whole decision: in a category it is imported there, and anywhere else it is
   not. "Everything else" holds the rest: what is still to place, money back,
   matches, transfers, what is left out and what cannot go in.

   Where each row belongs is worked out by sortReview (lib/imports.js) from the
   server's own reading of it, which is read again after every change.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnchoredMenu, EmptyState, Icons, RangeSlider, TextInline } from './ui/index.js';
import { cx, filterChoices, fmt, importOutcome, matchesFilters, matchesSearch, shortDate, sortReview, transferLines, withinADay } from './lib/index.js';
import { MONTH_NAMES } from './lib/dates.js';
import { useStore } from './store.jsx';

/* ---- decisions, and taking them back ----------------------------------- */

/* Every decision is one write, remembered with what it replaced so Undo can
   write that back. `aside` is the rows taken out of a category in this sheet:
   the server only knows them as unticked, which is also what "leave out"
   means, so this is what keeps them waiting for another category instead.
   Closing the sheet forgets it, and they read as left out, which is what
   Confirm does with them either way. Held by the sheet, so it outlives a trip
   back to the files. */
export function useDecisions(write) {
  const [aside, setAside] = useState(() => new Set());
  const [past, setPast] = useState([]);
  const mark = (id, on) => setAside((s) => {
    const next = new Set(s);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const apply = async (row, patch, setsAside) => {
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, row.decisions[k] ?? null]));
    const wasAside = aside.has(row.id);
    // A name or a note says nothing about where the row goes.
    const moves = Object.keys(patch).some((k) => k !== "name" && k !== "note");
    if (moves) mark(row.id, setsAside);
    if (await write(row, patch)) return { row, patch: before, wasAside };
    if (moves) mark(row.id, wasAside);
    return null;
  };
  // The same decision on several rows is one step to undo.
  const decideAll = async (rows, patch, setsAside = false) => {
    const step = [];
    for (const row of rows) {
      const done = await apply(row, patch, setsAside);
      if (done) step.push(done);
    }
    if (step.length > 0) setPast((p) => [...p, step]);
  };
  const decide = (row, patch, setsAside) => decideAll([row], patch, setsAside);
  const undo = async () => {
    const last = past[past.length - 1];
    if (!last) return;
    setPast((p) => p.slice(0, -1));
    for (const { row, patch, wasAside } of [...last].reverse()) {
      mark(row.id, wasAside);
      await write(row, patch);
    }
  };
  const reset = () => { setAside(new Set()); setPast([]); };
  return { aside, decide, decideAll, undo, canUndo: past.length > 0, reset };
}

/* What each move writes. Money in keeps its purchase's category, so only its
   tick changes. */
const place = (row, categoryId) => (row.direction === "credit"
  ? { included: true }
  : { categoryId, included: true, ...(row.kind === "transfer" && { kind: "spend" }), ...(row.decisions.linkedEntryId != null && { linkedEntryId: null }) });
const takeOut = (row) => (row.direction === "credit" ? { included: false } : { included: false, categoryId: null });

/* ---- one transaction ---------------------------------------------------- */

/* The label chips worth showing: the ones the row's place or its second line
   does not already say. Coloured by severity (DESIGN.md, The Label Chip
   Exception). */
const SAID = new Set(["ok", "uncategorised", "low_confidence", "possible_duplicate", "transfer", "credit", "refund", "money_back", "not_in_month"]);
const SEVERITY_CLASS = { block: "is-block", warn: "is-warn", info: "is-info" };

/* The line under a name: what is worth knowing before placing it. */
function why(row, { categoryId, catName, currency }) {
  const linkedId = row.decisions.linkedEntryId;
  if (linkedId != null) {
    const d = row.duplicates.find((x) => x.id === linkedId);
    return d ? `Same as ${d.name || "an existing entry"}, ${shortDate(d.spentOn)}` : "Same as an existing entry";
  }
  if (row.parseError) return row.parseError;
  if (row.kind === "transfer") {
    const m = row.transferMatch, back = row.direction === "credit";
    if (!m) return "Marked by you";
    return `${back ? "From" : "To"} ${m.accountName}${m.on ? `, ${back ? "left" : "arrived"} ${shortDate(m.on)}` : ""}`;
  }
  if (row.maybeTransfer) return "Looks like a transfer";
  if (row.refund) return `Refund of ${row.refund.purchase.name}, ${shortDate(row.refund.purchase.spentOn)}`;
  if (row.direction === "credit") return "Money in, no purchase found";
  if (row.duplicates.length > 0) {
    const d = row.duplicates[0];
    return `You already have ${fmt(currency, d.amountCents / 100)} on ${shortDate(d.spentOn)}${d.name && d.name !== row.name ? `, ${d.name}` : ""}`;
  }
  if (row.teaches) return `Not imported, but remembered as ${catName(row.categoryId)}`;
  if (!row.included && row.categoryId != null && row.categoryId !== categoryId) return `Probably ${catName(row.categoryId)}`;
  return null;
}

/* `categoryId` is the category page it is drawn on, where the whole row is a
   tick; without one it is on Everything else, where it has a picker and the
   likely answers as buttons. Renaming, a note and the rarer choices are in the
   two buttons at its end. */
function ReviewRow({ row, categoryId = null, inPlace, review, currency, catName, decide, decideAll }) {
  const [picking, setPicking] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [noting, setNoting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const menuBtn = useRef(null);
  const el = useRef(null);
  useEffect(() => { if (noting) el.current?.querySelector(".upload-note input")?.focus(); }, [noting]);
  useEffect(() => { if (renaming) el.current?.querySelector(".sort-rename input, input.sort-rename")?.focus(); }, [renaming]);

  const refused = row.labels.some((l) => l.severity === "block");
  const transfer = row.kind === "transfer";
  const linked = row.decisions.linkedEntryId != null;
  const moneyIn = row.direction === "credit";
  const placed = row.included && !refused && !transfer && !linked;
  const note = row.decisions.note || "";
  const notable = !refused && !linked && !transfer && (!moneyIn || row.writesAs === "refund");
  const noteOpen = notable && (noting || note !== "");
  const same = row.duplicates.length > 0 && !linked && !refused && !placed && !transfer;

  // A tick moves the row to the other list, which draws it afresh; the
  // keyboard follows it there rather than starting again from the top.
  const toggle = async () => {
    await (inPlace ? decide(row, takeOut(row), true) : decide(row, place(row, categoryId)));
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      document.querySelector(`[data-row-id="${row.id}"] input[type="checkbox"]`)?.focus({ preventScroll: true });
    }, 0);
  };
  // With several possible other halves, which one is yours to say.
  const halves = row.transferOptions || [];
  // So is one dated more than a day away.
  const asTransfer = () => {
    const other = review.accounts.flatMap((a) => a.rows).find((r) => r.id === halves[0]);
    const far = other && !withinADay(other.spentOn, row.spentOn);
    if (halves.length > 1 || far) return setPairing(true);
    return decideAll(other ? [row, other] : [row], { kind: "transfer" });
  };
  const match = (id) => { setPicking(false); decide(row, { linkedEntryId: id }); };

  const options = [];
  if (!refused) {
    options.push({ key: "rename", text: "Rename", hint: "The name its entry is written with", run: () => setRenaming(true) });
    if (linked) options.push({ key: "unlink", text: "Unlink", hint: "It is not the entry it was matched to", run: () => decide(row, { linkedEntryId: null }) });
    if (moneyIn && !transfer) options.push({ key: "refund", text: "Refund of…", hint: "Choose the purchase this money gives back for", run: () => setPicking(true) });
    if (row.duplicates.length > 0 && !linked && !transfer) options.push({ key: "same", text: "Same as existing…", hint: "Match a spend you already typed in", run: () => setPicking(true) });
    if (!linked) options.push({ key: "transfer", text: "Transfer", checked: transfer,
      hint: transfer ? "Treat this as spending again" : "Money moved between your own accounts",
      run: () => (transfer ? decide(row, { kind: "spend" }) : asTransfer()) });
    if (!linked && !transfer) options.push({ key: "leave", text: "Leave out", hint: "Don't import it", run: () => decide(row, { included: false }) });
    if (categoryId != null && !moneyIn) options.push({ key: "learn", text: "Leave out, but remember",
      hint: `Don't import it, and learn that it is ${catName(categoryId)}`, run: () => decide(row, { included: false, categoryId }) });
  }

  // On Everything else the answers need the room the date would take, so it
  // joins the second line.
  const dated = [shortDate(row.spentOn), row.account].filter(Boolean).join(" · ");
  const line = [categoryId == null && dated, why(row, { categoryId, catName, currency })].filter(Boolean).join(" · ");
  const name = (
    <span className="sort-name">
      {renaming ? (
        <span className="sort-rename" onBlur={() => setRenaming(false)}>
          <TextInline value={row.name} label={`Name for ${row.name}`} onCommit={(v) => { if (v !== row.name) decide(row, { name: v }); }} />
        </span>
      ) : <span className="truncate" title={row.name}>{row.name}</span>}
      {line && <span className="sort-why">{line}</span>}
    </span>
  );
  const chips = row.labels.filter((l) => !SAID.has(l.key) && SEVERITY_CLASS[l.severity])
    .map((l) => <span key={l.key} className={cx("upload-chip", SEVERITY_CLASS[l.severity])}>{l.text}</span>);
  const amount = <span className={cx("num upload-amount", moneyIn && "is-in")}>{row.amountCents == null ? "" : fmt(currency, (moneyIn ? 1 : -1) * row.amountCents / 100, { sign: true })}</span>;
  const answer = (key, text, run, quiet) => <button key={key} type="button" data-answer={key} className={cx("btn btn-sm", quiet && "btn-ghost")} onClick={run}><span className="truncate">{text}</span></button>;
  const sameOne = same && answer("same", "Same one", () => (row.duplicates.length === 1 ? match(row.duplicates[0].id) : setPicking(true)));

  const answers = [];
  if (categoryId == null && !refused) {
    if (row.maybeTransfer && !linked) answers.push(answer("transfer", "Transfer?", asTransfer));
    if (transfer && halves.length > 0) answers.push(answer("half", "Find other half", () => setPairing((o) => !o)));
    if (linked) answers.push(answer("unlink", "Unlink", () => decide(row, { linkedEntryId: null })));
    else if (moneyIn && !transfer) {
      if (placed) answers.push(answer("back", "Take out", () => decide(row, takeOut(row), true)));
      else {
        answers.push(answer("refund", "Refund of…", () => setPicking(true)));
        if (row.writesAs) answers.push(answer("take", row.writesAs === "refund" ? "Add the refund" : "Money back", () => decide(row, { included: true })));
        if (row.decisions.included !== false) answers.push(answer("leave", "Leave out", () => decide(row, { included: false })));
      }
    } else if (transfer) {
      // It writes nothing, so it needs no category. A pair has this on its line.
      if (row.transferMatch?.on == null) answers.push(answer("split", "Not a transfer", () => decide(row, { kind: "spend" }), true));
    } else {
      if (sameOne) answers.push(sameOne);
      if (row.categoryId != null) answers.push(answer("guess", `${catName(row.categoryId)}?`, () => decide(row, place(row, row.categoryId))));
      answers.push(<CategoryPicker key="pick" row={row} categories={review.categories} onPick={(id) => decide(row, place(row, id))} />);
    }
  }

  return (
    <li ref={el} data-row-id={row.id}>
      <div className={cx("sort-row", refused && "is-refused", inPlace && "is-placed")}>
        {categoryId != null ? (
          <label className="sort-pick">
            <input type="checkbox" className="upload-tick" checked={!!inPlace} aria-label={`${row.name} in ${catName(categoryId)}`} onChange={toggle} />
            {name}{chips}{sameOne}<span className="sort-when" title={dated}>{shortDate(row.spentOn)}<span className="sort-account"> · {row.account}</span></span>{amount}
          </label>
        ) : (
          <div className="sort-pick">{name}{chips}{answers.length > 0 && <span className="sort-answers">{answers}</span>}{amount}</div>
        )}
        <span className="upload-actions">
          {!refused && (
            <>
              <button type="button" className={cx("icon-btn compact subtle", noteOpen && "is-open")} disabled={!notable}
                aria-label={`Add a note to ${row.name}`} aria-expanded={noteOpen}
                title={notable ? "Note" : "This row writes no entry of its own, so it takes no note"}
                onClick={() => setNoting((n) => !n || note !== "")}><Icons.edit size={14} /></button>
              <button ref={menuBtn} type="button" data-row-menu className={cx("icon-btn compact subtle", (menuOpen || picking) && "is-open")}
                aria-label={`More for ${row.name}`} aria-expanded={menuOpen} title="More"
                onClick={() => (picking ? setPicking(false) : setMenuOpen((o) => !o))}><Icons.down size={14} /></button>
            </>
          )}
          {menuOpen && (
            <AnchoredMenu anchorRef={menuBtn} className="upload-row-menu" label={`Options for ${row.name}`} onClose={closeMenu}>
              {(close) => options.map((o, i) => (
                <button key={o.key} type="button" className="move-menu-item" autoFocus={i === 0} data-option={o.key}
                  onClick={() => { close(); o.run(); }}>
                  <span className="upload-menu-text">
                    <span>{o.text}</span>
                    <span className="upload-menu-hint">{o.hint}</span>
                  </span>
                  {o.checked && <Icons.check size={14} />}
                </button>
              ))}
            </AnchoredMenu>
          )}
        </span>
      </div>
      {noteOpen && (
        <div className={cx("upload-note", categoryId != null && "is-ticked")}>
          <TextInline value={note} allowEmpty className="upload-note-field" label={`Note on ${row.name}`} placeholder="Add a note"
            onCommit={(v) => {
              if (v !== note) decide(row, { note: v || null });
              if (!v) setNoting(false);
            }} />
        </div>
      )}
      {pairing && (
        <OtherHalves row={row} review={review} currency={currency}
          onPick={(other) => { setPairing(false); decideAll([row, other], { kind: "transfer" }); }}
          onNone={transfer ? null : () => { setPairing(false); decide(row, { kind: "transfer" }); }} />
      )}
      {picking && moneyIn && (
        <RefundCandidates row={row} currency={currency}
          onPick={(refundOf) => { setPicking(false); decide(row, { refundOf, included: null }); }} />
      )}
      {picking && !moneyIn && !linked && (
        <div className="upload-candidates" role="group" aria-label={`Entries ${row.name} may be the same as`}>
          <div className="eyebrow upload-candidates-head">Already in this month</div>
          {row.duplicates.map((d) => (
            <div key={d.id} className="upload-candidate">
              <span className="num upload-date">{shortDate(d.spentOn)}</span>
              <span className="upload-candidate-name truncate">{d.name || "Unnamed"}</span>
              <span className="upload-candidate-cat truncate">{d.categoryName}</span>
              <span className="num upload-amount">{fmt(currency, -d.amountCents / 100)}</span>
              <button type="button" className="btn btn-sm" aria-label={`Match to ${d.name || "this entry"}`} onClick={() => match(d.id)}>Match</button>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

const monthShort = (key) => MONTH_NAMES[Number(key.slice(5, 7)) - 1].slice(0, 3);

/* The purchases money in could be a refund of, best first, and "No
   purchase" (plain money in: money back if ticked). The one in use is marked
   rather than offered. A purchase in an earlier month says which: its
   refund is money back here, not a refund on that month's line.

   Under the suggestions, a search finds any other purchase, whatever the
   shop or card: cashback or someone paying you back names no shop. It lists
   recent purchases as it opens and narrows as you type. */
const SEARCH_DELAY = 150;
function OtherHalves({ row, review, currency, onPick, onNone }) {
  const rows = review.accounts.flatMap((a) => a.rows.map((r) => ({ ...r, account: a.account.name })));
  return (
    <div className="upload-candidates" data-halves-for={row.id} role="group" aria-label={`The other half of ${row.name}`}>
      <div className="eyebrow upload-candidates-head">{row.direction === "credit" ? "Where it came from" : "Where it went"}</div>
      {row.transferOptions.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((r) => (
        <div key={r.id} className="upload-candidate">
          <span className="num upload-date">{shortDate(r.spentOn)}</span>
          <span className="upload-candidate-name truncate">{r.name}</span>
          <span className="upload-candidate-cat truncate">{r.account}</span>
          <span className="num upload-amount">{fmt(currency, (r.direction === "credit" ? 1 : -1) * r.amountCents / 100, { sign: true })}</span>
          <button type="button" className="btn btn-sm" aria-label={`${r.name} on ${r.account} is the other half`} onClick={() => onPick(r)}>Use</button>
        </div>
      ))}
      {onNone && (
        <div className="upload-candidate upload-candidate-none">
          <span className="upload-candidate-name">None of these</span>
          <button type="button" className="btn btn-sm" aria-label="A transfer, but none of these is the other half" onClick={onNone}>Use</button>
        </div>
      )}
    </div>
  );
}

function RefundCandidates({ row, currency, onPick }) {
  const { imports } = useStore();
  const inUse = row.refund ? row.refund.purchase.ref : null;
  const same = (ref) => inUse && inUse.kind === ref.kind && inUse.id === ref.id;
  const chose = row.decisions.refundOf;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      imports.refundOptions(row.id, query).then((list) => { if (live) setFound(list); }, () => { if (live) setFound([]); });
    }, query ? SEARCH_DELAY : 0);
    return () => { live = false; clearTimeout(t); };
  }, [imports, row.id, query]);
  const suggested = new Set(row.refundCandidates.map((p) => `${p.ref.kind}:${p.ref.id}`));
  const others = (found || []).filter((p) => !suggested.has(`${p.ref.kind}:${p.ref.id}`));

  const option = (p) => (
    <div key={`${p.ref.kind}:${p.ref.id}`} className="upload-candidate">
      <span className="num upload-date">{shortDate(p.spentOn)}</span>
      <span className="upload-candidate-name truncate">{p.name}</span>
      <span className="upload-candidate-cat truncate">
        {[p.categoryName, p.sameMonth ? null : `${monthShort(p.month)} · money back`].filter(Boolean).join(" · ")}
      </span>
      <span className="num upload-amount" title={p.remainingCents < p.amountCents ? `${fmt(currency, p.remainingCents / 100)} not yet refunded` : undefined}>
        {fmt(currency, -p.amountCents / 100)}
      </span>
      {same(p.ref) ? (
        <span className="upload-candidate-used">In use</span>
      ) : (
        <button type="button" className="btn btn-sm" aria-label={`A refund of ${p.name}, ${shortDate(p.spentOn)}`}
          onClick={() => onPick(p.ref.kind === "entry" ? { entryId: p.ref.id } : { rowId: p.ref.id })}>Use</button>
      )}
    </div>
  );

  return (
    <div className="upload-candidates" data-refund-candidates-for={row.id} role="group" aria-label={`Purchases ${row.name} may be a refund of`}>
      {row.refundCandidates.length > 0 && (
        <>
          <div className="eyebrow upload-candidates-head">A refund of</div>
          {row.refundCandidates.map(option)}
        </>
      )}
      <div className="upload-candidate upload-candidate-search">
        <span className="upload-search">
          <Icons.search size={14} />
          <input className="tinput" type="search" value={query} aria-label="Find a purchase"
            placeholder={row.refundCandidates.length ? "Another purchase" : "Find the purchase"}
            autoFocus={row.refundCandidates.length === 0}
            onChange={(e) => setQuery(e.target.value)} />
        </span>
      </div>
      {others.map(option)}
      {found && others.length === 0 && (
        <div className="upload-candidate upload-candidate-none">
          <span className="upload-candidate-name truncate">{query ? "No purchase matches" : "No other purchases"}</span>
          <span className="upload-candidate-cat truncate">From the last 90 days, with room for this refund</span>
        </div>
      )}
      <div className="upload-candidate upload-candidate-none">
        <span className="upload-candidate-name truncate">{row.refundCandidates.length || others.length ? "None of these" : "No purchase"}</span>
        <span className="upload-candidate-cat truncate">Money back if ticked</span>
        {chose === "none" ? (
          <span className="upload-candidate-used">In use</span>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => onPick("none")}>No purchase</button>
        )}
      </div>
      {chose != null && (
        <div className="upload-candidate upload-candidate-none">
          <span className="upload-candidate-name truncate">Go back to the suggestion</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onPick(null)}>Reset</button>
        </div>
      )}
    </div>
  );
}

/* The category picker: a native select, redrawn like every select in the
   app, grouped by group as quick entry's item picker is. It offers the
   month's plan and nothing else: a category it lacks is added to the plan
   first, so that no import adds one in passing. */
function CategoryPicker({ row, categories, onPick }) {
  const groups = [];
  for (const c of categories.filter((x) => x.inMonth)) {
    let g = groups.find((x) => x.key === c.groupId);
    if (!g) groups.push((g = { key: c.groupId, label: c.groupName, items: [] }));
    g.items.push(c);
  }
  return (
    <select className="tinput sel sort-picker" value=""
      aria-label={`Category for ${row.name}`}
      onChange={(e) => { if (e.target.value) onPick(Number(e.target.value)); }}>
      <option value="">Choose a category</option>
      {groups.map((g) => (
        <optgroup key={g.key} label={g.label}>
          {g.items.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/* ---- a category's plan ---------------------------------------------------- */

/* What the month will have spent on it once this is imported, against its
   plan. Solid is what was spent already, light is what this adds, and past the
   plan it is in the failure hue. */
function PlanBar({ cat }) {
  const span = Math.max(cat.plannedCents, cat.afterCents, cat.beforeCents, 1);
  const w = (cents) => `${Math.max(0, Math.min(100, (cents / span) * 100))}%`;
  const over = cat.afterCents > cat.plannedCents;
  return (
    <div className="sort-bar" role="img" aria-label={over ? "Over plan after this import" : "Within plan after this import"}>
      <span className="sort-bar-new" style={{ width: w(Math.min(cat.afterCents, cat.plannedCents)) }} />
      <span className="sort-bar-old" style={{ width: w(Math.min(cat.beforeCents, cat.afterCents, cat.plannedCents)) }} />
      {over && <span className="sort-bar-over" style={{ left: w(cat.plannedCents) }} />}
    </div>
  );
}

/* A count on the rail: green for what is going into the category, amber for
   what may belong to it. Nothing is drawn, or kept room for, at zero. */
function Count({ n, tone, says }) {
  if (n === 0) return null;
  return <span className={cx("num sort-count", tone)} role="img" aria-label={`${n} ${says}`} title={`${n} ${says}`}>{n}</span>;
}

function SearchBox({ value, onChange }) {
  return (
    <span className="upload-search">
      <Icons.search size={14} />
      <input className="tinput" type="search" value={value} placeholder="Find by name or amount" aria-label="Find a transaction by name or amount" onChange={(e) => onChange(e.target.value)} />
    </span>
  );
}

const NO_FILTERS = { days: null, amounts: null, accounts: [] };

/* What the list holds sets what can be asked of it: a filter that could not
   change anything is not drawn. */
function Filters({ rows, value, onChange, currency }) {
  const { days, amounts, accounts } = filterChoices(rows);
  const names = [...new Set([...accounts, ...value.accounts])].sort((a, b) => a.localeCompare(b));
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <div className="sort-filters" role="group" aria-label="Filters">
      {days.length > 1 && (
        <RangeSlider label="Date" names={["From date", "To date"]} stops={days} value={value.days} format={shortDate} onChange={(v) => set({ days: v })} />
      )}
      {amounts.length > 1 && (
        <RangeSlider label="Amount" names={["Smallest amount", "Largest amount"]} stops={amounts} value={value.amounts}
          format={(c) => fmt(currency, c / 100)} onChange={(v) => set({ amounts: v })} />
      )}
      {names.length > 1 && (
        <div className="sort-filter-accounts" role="group" aria-label="Bank account">
          {names.map((name) => {
            const on = value.accounts.includes(name);
            return (
              <button key={name} type="button" className="btn btn-sm sort-filter-account" aria-pressed={on}
                onClick={() => set({ accounts: on ? value.accounts.filter((n) => n !== name) : [...value.accounts, name] })}>
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Rows({ title, count, rows, search, ...shared }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(NO_FILTERS);
  if (rows.length === 0) return null;
  const set = [narrow.days, narrow.amounts, narrow.accounts.length > 0].filter(Boolean).length;
  // Placing rows can shorten the list; what is narrowing it stays in reach.
  const long = rows.length > SEARCH_FROM || query !== "" || set > 0;
  const shown = search ? rows.filter((r) => matchesSearch(r, query) && matchesFilters(r, narrow)) : rows;
  return (
    <section className="sort-block" aria-label={title}>
      <div className="sort-block-head">
        <h3>{title} <span className="num">{shown.length < rows.length ? `${shown.length} of ${rows.length}` : count ?? rows.length}</span></h3>
        {search && long && (
          <div className="sort-find">
            {set > 0 && <button type="button" className="btn btn-sm btn-ghost btn-quiet" onClick={() => setNarrow(NO_FILTERS)}>Clear filters</button>}
            <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <Icons.filter size={14} /> Filter{set > 0 && <span className="num sort-filter-count" aria-label={`${set} set`}>{set}</span>}
            </button>
            <SearchBox value={query} onChange={setQuery} />
          </div>
        )}
      </div>
      {search && long && open && <Filters rows={rows} value={narrow} onChange={setNarrow} currency={shared.currency} />}
      <ul className="sort-list">{shown.map((r) => <ReviewRow key={r.id} row={r} {...shared} />)}</ul>
      {shown.length === 0 && <p className="sort-quiet">Nothing here matches.</p>}
    </section>
  );
}
/* A waiting list longer than this gets a search. */
const SEARCH_FROM = 12;

/* A list that folds under its heading. Closed until asked for, unless it
   `startsOpen`: then it is part of the page, and folding it is making room. */
function Fold({ title, rows, startsOpen = false, ...shared }) {
  const [open, setOpen] = useState(startsOpen);
  if (rows.length === 0) return null;
  return (
    <section className="sort-block" aria-label={title}>
      <button type="button" className={cx("upload-fold", startsOpen && "is-heading", open && "is-open")} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icons.right size={14} className="upload-fold-caret" /> {title} <span className="num">{rows.length}</span>
      </button>
      {open && <ul className="sort-list">{rows.map((r) => <ReviewRow key={r.id} row={r} {...shared} />)}</ul>}
    </section>
  );
}

/* ---- transfers ------------------------------------------------------------
   Money out of one account and into another is one thing that happened, so it
   is one line; the bank's two rows are inside it. */
function TransferLine({ line, ...shared }) {
  const [open, setOpen] = useState(false);
  const { currency, decideAll } = shared;
  // Banks date the two sides on their own, so it can "arrive" before it left.
  const when = line.left === line.arrived ? shortDate(line.left)
    : line.left < line.arrived ? `Left ${shortDate(line.left)}, arrived ${shortDate(line.arrived)}`
    : `${shortDate(line.arrived)} to ${shortDate(line.left)}`;
  const title = `${line.from} to ${line.to}`;
  return (
    <li data-transfer={line.id}>
      <div className="sort-row">
        <button type="button" className={cx("transfer-line", open && "is-open")} aria-expanded={open}
          aria-label={`${title}, ${fmt(currency, line.amountCents / 100)}, ${when}`} onClick={() => setOpen((o) => !o)}>
          <Icons.right size={14} className="upload-fold-caret" />
          <span className="sort-name">
            <span className="truncate">{line.from} <span aria-hidden="true">→</span> {line.to}</span>
            <span className="sort-why">{when}{!line.whole && " · Other half is in another import"}</span>
          </span>
          <span className="num upload-amount">{fmt(currency, line.amountCents / 100)}</span>
        </button>
        <button type="button" className="btn btn-sm btn-ghost" data-answer="split" onClick={() => decideAll(line.rows, { kind: "spend" })}>Not a transfer</button>
      </div>
      {open && <ul className="sort-list transfer-halves">{line.rows.map((r) => <ReviewRow key={r.id} row={r} {...shared} />)}</ul>}
    </li>
  );
}

function TransfersPage({ pairs, lone, ...shared }) {
  const [query, setQuery] = useState("");
  const found = (l) => [l.from, l.to, ...l.rows.map((r) => r.name)].some((name) => matchesSearch({ name, amountCents: l.amountCents }, query));
  const shown = pairs.filter(found);
  return (
    <>
      <div className="sort-title"><h2>Transfers</h2></div>
      <p className="sort-quiet">{pairs.length + lone.length === 0
        ? "No transfers in this upload."
        : "Money moved between your own accounts. What leaves one arrives in another, so none of it is imported."}</p>
      <Rows title="Other half not found" rows={lone} {...shared} />
      {pairs.length > 0 && (
        <section className="sort-block" aria-label="Cancelled out">
          <div className="sort-block-head">
            <h3>Cancelled out <span className="num">{pairs.length}</span></h3>
            {pairs.length > SEARCH_FROM && <SearchBox value={query} onChange={setQuery} />}
          </div>
          <ul className="sort-list">{shown.map((l) => <TransferLine key={l.id} line={l} {...shared} />)}</ul>
          {shown.length === 0 && <p className="sort-quiet">Nothing here matches.</p>}
        </section>
      )}
    </>
  );
}

/* Nothing is waiting any more: said where the waiting list was, so it turns up
   under the last tick as well as on Everything else. */
function AllPlaced({ canConfirm }) {
  return (
    <div className="sort-done" role="status">
      <span className="sort-count is-sure"><Icons.check size={16} strokeWidth={3} /></span>
      <div>
        <strong>Every transaction has a place</strong>
        {canConfirm && <span>Press Confirm when you're ready to import.</span>}
      </div>
    </div>
  );
}

/* ---- the review ----------------------------------------------------------- */
/* The two pages that are not a category, at the foot of the rail. */
const TRANSFERS = "transfers", REST = "rest";
const PAGE_NAME = { [TRANSFERS]: "Transfers", [REST]: "Everything else" };

function ReviewStep({ review, currency, busy, decisions, onBack, onDiscard, onConfirm }) {
  const { aside, decide, decideAll, undo, canUndo } = decisions;
  const sorted = sortReview(review, aside);
  const { cats } = sorted;
  const moves = transferLines(sorted.transfers);
  const moveCount = moves.pairs.length + moves.lone.length;
  const money = (cents) => fmt(currency, cents / 100);
  const catName = (id) => cats.find((c) => c.id === id)?.name || "another category";
  const busyCat = (c) => c.rows.length > 0 || c.probable.length > 0;

  const [picked, setPicked] = useState(() => (cats.find((c) => c.rows.length > 0) || cats.find(busyCat) || cats.find((c) => c.inMonth) || { id: REST }).id);
  const [seen, setSeen] = useState(() => new Set());
  const cat = cats.find((c) => c.id === picked);
  const at = cat ? cat.id : picked === TRANSFERS ? TRANSFERS : REST;
  const go = (id) => { setSeen((s) => new Set(s).add(at)); setPicked(id); };

  const total = review.accounts.reduce((n, a) => n + a.rows.length, 0);
  if (total === 0) {
    return (
      <div data-review className="sort-none">
        <EmptyState icon={Icons.copy} inline>None of these files had a transaction in them to review.</EmptyState>
        <button type="button" className="btn btn-sm" onClick={onBack}><Icons.left size={14} /> Back to files</button>
      </div>
    );
  }

  // The rail: this month's categories by group, and any other that already
  // has something in it, so it can be seen and taken out.
  const onRail = cats.filter((c) => c.inMonth || busyCat(c) || c.id === at);
  const groups = [];
  for (const c of onRail) {
    let g = groups.find((x) => x.id === c.groupId);
    if (!g) groups.push((g = { id: c.groupId, name: c.groupName, cats: [] }));
    g.cats.push(c);
  }
  const ordered = groups.flatMap((g) => g.cats);
  const stops = [...ordered.filter((c) => busyCat(c) || c.id === at).map((c) => c.id), ...(sorted.transfers.length > 0 || at === TRANSFERS ? [TRANSFERS] : []), REST];
  const next = stops[stops.indexOf(at) + 1];

  const stop = (c) => (
    <button key={c.id} type="button" data-category={c.id} className={cx("sort-stop", c.id === at && "is-on", !busyCat(c) && "is-none")}
      aria-current={c.id === at ? "true" : undefined} onClick={() => go(c.id)}>
      <span className="sort-stop-name">
        <span className="truncate" title={c.name}>{c.name}</span>
        {seen.has(c.id) && c.rows.length > 0 && <Icons.check size={13} aria-label="Looked at" />}
      </span>
      {c.over && <span className="sort-over">Over</span>}
      <Count n={c.probable.length} tone="is-maybe" says="to check" />
      <Count n={c.rows.length} tone="is-sure" says="going in" />
    </button>
  );

  const page = (id, says, done) => (
    <button type="button" data-category={id} className={cx("sort-stop", id === at && "is-on", done && "is-done")}
      aria-current={id === at ? "true" : undefined} onClick={() => go(id)}>
      <span className="truncate">{PAGE_NAME[id]}</span>
      {says && <span className="sort-check">{says}</span>}
      {done && <span className="sort-count is-sure"><Icons.check size={11} strokeWidth={3} /></span>}
    </button>
  );

  const shared = { review, currency, catName, decide, decideAll };
  const rest = sorted.waiting.filter((r) => !cat || !cat.probable.includes(r));
  // Money in goes to a category only through the purchase it refunds.
  const candidates = rest.filter((r) => r.direction !== "credit");

  const out = importOutcome(review);
  const allPlaced = sorted.waiting.length === 0;
  const nothing = out.count + out.linked + out.learnt + out.refunds + out.moneyBack === 0;

  return (
    <div data-review className="sort">
      <div className="sort-main">
        <div className="sort-side">
          <nav className="sort-rail" aria-label="Categories">
            {groups.map((g) => <div key={g.id} className="sort-group"><h3>{g.name}</h3>{g.cats.map(stop)}</div>)}
          </nav>
          <div className="sort-pages">
            {page(TRANSFERS, moveCount > 0 && String(moveCount))}
            {page(REST, allPlaced ? "All placed" : `${sorted.waiting.length} to place`, allPlaced)}
          </div>
          <div className="sort-side-foot">
            <button type="button" className="btn btn-sm btn-ghost" onClick={onBack}><Icons.left size={14} /> Back to files</button>
            <button type="button" className="btn btn-sm btn-ghost btn-quiet" onClick={onDiscard}>Discard</button>
          </div>
        </div>

        <div className="sort-page" key={at}>
          {cat ? (
            <>
              <div className="sort-title">
                <h2>{cat.name}</h2>
                <span className={cx("num sort-figure", cat.afterCents > cat.plannedCents && "is-over")}>
                  <strong>{money(cat.afterCents)}</strong> of {money(cat.plannedCents)}
                </span>
              </div>
              <PlanBar cat={cat} />
              {!cat.inMonth && <p className="sort-quiet">Not in this month's plan. Importing into it adds a line at {money(0)}.</p>}
              {cat.rows.length === 0 && <p className="sort-quiet">Nothing in {cat.name} yet. Tick what belongs here.</p>}
              <Fold title="In this category" rows={cat.rows} startsOpen inPlace categoryId={cat.id} {...shared} />
              <Rows title={`Probably ${cat.name} too`} rows={cat.probable} categoryId={cat.id} {...shared} />
              {allPlaced && <AllPlaced canConfirm={!nothing} />}
              {cat.inMonth && <Rows title="Any of these?" rows={candidates} search categoryId={cat.id} {...shared} />}
            </>
          ) : at === TRANSFERS ? (
            <TransfersPage {...moves} {...shared} />
          ) : (
            <>
              <div className="sort-title"><h2>Everything else</h2></div>
              {allPlaced && <AllPlaced canConfirm={!nothing} />}
              <Rows title="Still to place" rows={sorted.waiting} search {...shared} />
              <Rows title="Money back" rows={sorted.moneyBack} {...shared} />
              <Rows title="Already in your budget" rows={sorted.matched} {...shared} />
              <Fold title="Left out" rows={sorted.leftOut} {...shared} />
              <Fold title="Outside this month" rows={sorted.outside} {...shared} />
              <Fold title="Can't be imported" rows={sorted.refused} {...shared} />
            </>
          )}
        </div>
      </div>
      <div className="sort-foot">
        <button type="button" className="btn btn-sm btn-ghost" disabled={!canUndo} onClick={undo}>Undo</button>
        {next != null && (
          <button type="button" data-next className="btn btn-sm sort-next" onClick={() => go(next)}>
            <span className="truncate">Next: {PAGE_NAME[next] || catName(next)}</span> <Icons.right size={14} />
          </button>
        )}
        <button type="button" className="btn btn-primary sort-confirm" disabled={busy || nothing} onClick={onConfirm}>Confirm</button>
      </div>
    </div>
  );
}

export { ReviewStep };
