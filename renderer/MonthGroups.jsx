/* ============================================================
   Groups & Items - collapsible groups, inline edit, quick-add,
   reorder, delete-this-month-only, and the New Month flow.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnchoredMenu, ChoiceDialog, ConfirmDialog, DayField, FieldChip, Icons, MiniBar, Modal, MoneyInput, TextInline } from './ui/index.js';
import { cx, entryDate, evalMoney, fmt, groupActual, groupAllocated, isExpr, itemActual, monthLabel, nextEntryDate, nextMonthId, normalizeItemName, refundOfNote, returnsNote, round2 } from './lib/index.js';
import { useStore } from './store.jsx';
import { AccountSelect } from './Accounts.jsx';
import { GroupIconPicker } from './GroupIcon.jsx';

/* ---- smooth open and close ---------------------------------------------
   Content that opens and closes slides its height instead of popping. It stays
   mounted while it closes, then unmounts, so a closed group costs nothing.
   Overflow is clipped only while it moves. */
const COLLAPSE_MS = 220;
function Collapse({ open, children }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    let t, raf;
    if (open) {
      setMounted(true);
      setMoving(true);
      raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setShown(true)); });
    } else {
      setShown(false);
      setMoving(true);
    }
    t = setTimeout(() => { setMoving(false); if (!open) setMounted(false); }, COLLAPSE_MS + 40);
    return () => { clearTimeout(t); cancelAnimationFrame(raf); };
  }, [open]);
  if (!mounted) return null;
  return (
    <div className={cx("collapse", shown && "is-open")}>
      <div className={cx("collapse-inner", moving && "is-moving")}>{children}</div>
    </div>
  );
}

/* ---- routing to an item's allocated field -------------------------------
   Moving an item to another group from its menu lands keyboard focus back on
   its allocated field, so that field needs an id to be found by. The id
   lives here, next to the markup that carries it. */
const allocFieldId = (itemId) => `alloc-field-${itemId}`;
const groupCardId = (groupId) => `group-card-${groupId}`;

/* Returns false when the row is not on screen at all (its group is collapsed),
   in which case the group's own toggle is the next best place to land. */
function focusAllocated(itemId, groupId) {
  const holder = document.getElementById(allocFieldId(itemId));
  const field = holder && holder.querySelector("input");
  if (field) {
    field.scrollIntoView({ block: "center", behavior: "smooth" });
    field.focus();
    return true;
  }
  const card = groupId != null && document.getElementById(groupCardId(groupId));
  const toggle = card && card.querySelector("button[aria-expanded]");
  if (toggle) {
    toggle.scrollIntoView({ block: "center", behavior: "smooth" });
    toggle.focus();
  }
  return false;
}

/* ---- reorder announcements ---------------------------------------------
   A keyboard move changes nothing a sighted user cannot see, and nothing at
   all for anyone else. One shared region does the telling: a region per row
   would move through the DOM with the row it announces, which is exactly the
   case screen readers do not reliably pick up. */
function announce(message) {
  let el = document.getElementById("reorder-live");
  if (!el) {
    el = document.createElement("div");
    el.id = "reorder-live";
    el.setAttribute("aria-live", "polite");
    el.setAttribute("role", "status");
    el.className = "sr-only";
    document.body.appendChild(el);
  }
  el.textContent = message;
}

/* The handle reorders by mouse (HTML5 drag on the row) or by keyboard. Both
   live here so the two paths cannot drift apart. Up and down call 'onMove';
   left and right call 'onAcross' when there is one (a group card's handle,
   which moves the group to the other column). */
function DragHandle({ label, onGrab, onRelease, onMove, onAcross, className = "",
  title = "Drag to reorder, or focus this and press the up and down arrow keys" }) {
  return (
    <button type="button" className={cx("drag-handle", className)} aria-label={label}
      title={title}
      onMouseDown={onGrab} onMouseUp={onRelease} onBlur={onRelease}
      onKeyDown={(e) => {
        if (onAcross && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          onAcross(e.key === "ArrowLeft" ? -1 : 1);
          return;
        }
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault(); // otherwise the page scrolls out from under the row
        onMove(e.key === "ArrowUp" ? -1 : 1);
      }}>
      <Icons.drag size={25} />
    </button>
  );
}

/* ---- the drag protocol --------------------------------------------------
   Groups reorder among themselves; items reorder inside a group and move
   between groups. Both kinds live in one hook above the group cards, because
   an item whose drag state belongs to the card it started in is an item that
   can never leave its group.

   One hook rather than five pieces of state threaded down as ten props: the
   card and the rows inside it then read the same drag from the same place, and
   every handler takes the id it acts on, so each caller binds itself instead
   of being handed a pre-bound arrow per row.

   'group' is the id being dragged; 'overGroup' is where a drop would land
   (see groupDropTarget): { swap: id } for the card it would swap with, or
   { column, beforeId } for a place in a column, a null beforeId for its end.
   'item' is { id, groupId }; 'overItem' is { groupId, targetId }, where a
   null targetId means append. */
function useBudgetDrag(month, dispatch) {
  const [group, setGroup] = useState(null);
  const [overGroup, setOverGroup] = useState(null);
  const [item, setItem] = useState(null);
  const [overItem, setOverItem] = useState(null);

  const endGroup = useCallback(() => { setGroup(null); setOverGroup(null); }, []);
  const endItem = useCallback(() => { setItem(null); setOverItem(null); }, []);

  return {
    group, overGroup, item, overItem, endGroup, endItem,
    /* Starting one kind clears the other. A row that unmounts mid-drag (rare,
       but the drag ends outside any listener that could clear it) never fires
       its own dragend, which would otherwise leave the other kind stuck set
       and a later drop misread as the wrong one. */
    startGroup: (id) => { setItem(null); setGroup(id); },
    startItem: (groupId, id) => { setGroup(null); setItem({ id, groupId }); },
    // Every pointer move fires this, so an unchanged target keeps its object
    // and React skips the render.
    overGroupAt: (target) => {
      if (group) setOverGroup((cur) => (sameDropTarget(cur, target) ? cur : target));
    },
    overItemAt: (groupId, targetId) => { if (item) setOverItem({ groupId, targetId }); },
    dropGroup: (target) => {
      if (group && target) {
        if (target.swap != null) dispatch({ type: "swapGroups", month, groupId: group, targetId: target.swap });
        else dispatch({ type: "moveGroup", month, groupId: group, column: target.column, beforeId: target.beforeId });
      }
      endGroup();
    },
  };
}

/* ---- the two columns ----------------------------------------------------
   Each group stores its column (0 left, 1 right), global like its order, so
   a card stays where it was put: adopting or adding a group never pushes
   another across. A column lists its groups in the global order. */
const COLUMN_NAMES = ["left", "right"];
const columnOf = (g) => (g.column === 1 ? 1 : 0);
function groupColumns(groups) {
  return [0, 1].map((c) => groups.filter((g) => columnOf(g) === c));
}

/* Where the dragged group would land, or null when the drop would change
   nothing: a swap with itself, or a place it already holds (just before
   itself, or just before the card that follows it). */
function groupDropTarget(groups, dragId, target) {
  if (!dragId || !target) return null;
  if (target.swap != null) return target.swap === dragId ? null : target;
  const list = groupColumns(groups)[target.column];
  const at = list.findIndex((g) => g.id === dragId);
  if (at >= 0) {
    const next = list[at + 1] ? list[at + 1].id : null;
    if (target.beforeId === dragId || target.beforeId === next) return null;
  }
  return target;
}

function sameDropTarget(a, b) {
  if (!a || !b) return a === b;
  return a.swap === b.swap && a.column === b.column && a.beforeId === b.beforeId;
}

/* How far into a card from its top or bottom edge a drop still means "put it
   next to this card" rather than "swap with it". At most a quarter of the
   card, so a collapsed card keeps a middle to swap on. */
const DROP_EDGE = 28;

/* The month's group cards in their two columns, and the drops between them.
   A drop on a card is the card's (a swap, or its top or bottom edge); a drop
   anywhere else in a column, the gaps between cards and the space under the
   last one, goes before the first card whose middle is below the pointer, or
   at the column's end. A line shows where while dragging. Below 1200px the
   columns stack, the left above the right. */
function GroupBoard({ groups, currency, dispatch, month, accounts, drag }) {
  const columns = groupColumns(groups);
  const at = drag.group && drag.overGroup && drag.overGroup.swap == null ? drag.overGroup : null;
  const gapAt = (e, column) => {
    const cards = [...e.currentTarget.querySelectorAll(":scope > .group-card")];
    const below = cards.find((el) => {
      const r = el.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    });
    return groupDropTarget(groups, drag.group, { column, beforeId: below ? Number(below.dataset.groupId) : null });
  };
  // One key wherever it is, so the line moves rather than remounting.
  const line = <div key="drop-line" className="group-drop-line" aria-hidden="true" />;
  return (
    <div className={cx("group-grid", drag.group && "is-dragging-group")}>
      {columns.map((list, column) => (
        <div key={column} className={cx("group-col", list.length === 0 && "is-empty")}
          onDragOver={(e) => {
            if (!drag.group) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            drag.overGroupAt(gapAt(e, column));
          }}
          onDrop={(e) => {
            if (!drag.group) return;
            e.preventDefault();
            drag.dropGroup(gapAt(e, column));
          }}>
          {list.flatMap((g) => [
            at && at.column === column && at.beforeId === g.id ? line : null,
            <GroupCard key={g.id} group={g} groups={groups} currency={currency} dispatch={dispatch} month={month}
              accounts={accounts} drag={drag} />,
          ])}
          {at && at.column === column && at.beforeId == null ? line : null}
        </div>
      ))}
    </div>
  );
}

/* ---- moving an item to another group ------------------------------------
   Both ways in, the row's Move menu and a cross-group drag, come through here
   so they cannot report differently or lose the way back. Undo needs the item
   that FOLLOWED the moved one, because that is what restores its old slot
   rather than merely its old group.

   A line whose category is in earlier months asks first whether those move
   too ("Every month") or keep it where it was ("From this month on", which
   splits the category). Returns the move function and the question, which
   the card renders. A split has no Undo: moving back would meet the old
   category in its group, and joining the two again is a merge. */
function useMoveItem(month, dispatch, groups) {
  const { toast } = useStore();
  const [ask, setAsk] = useState(null);
  const run = async ({ itemId, toGroupId, targetId, opts }, scope) => {
    const from = groups.find((g) => g.items.some((it) => it.id === itemId));
    const to = groups.find((g) => g.id === toGroupId);
    if (!from || !to || from.id === toGroupId) return;
    const idx = from.items.findIndex((it) => it.id === itemId);
    const name = from.items[idx].name;
    const backTo = from.id;
    const backBefore = idx + 1 < from.items.length ? from.items[idx + 1].id : null;
    const { ok } = await dispatch({ type: "moveItem", month, itemId, toGroupId, targetId, scope });
    if (!ok) return; // the failure has already been reported as an error toast
    if (scope === "fromMonth") toast(`Moved "${name}" to ${to.name} from this month on.`, "success");
    else toast(`Moved "${name}" to ${to.name}.`, "success", {
      label: "Undo",
      onAct: () => dispatch({ type: "moveItem", month, itemId, toGroupId: backTo, targetId: backBefore }),
    });
    // Keyboard focus after a menu-driven move: the row holding focus unmounts
    // here and remounts under the destination card, so there is nothing to hand
    // focus back to until the refetch has landed the item and React has
    // committed it - hence the frame. Drag drops never ask for this, so a mouse
    // drag never yanks focus somewhere the pointer didn't put it.
    if (opts.restoreFocus) requestAnimationFrame(() => focusAllocated(itemId, toGroupId));
  };
  const move = (itemId, toGroupId, targetId = null, opts = {}) => {
    const from = groups.find((g) => g.items.some((it) => it.id === itemId));
    const to = groups.find((g) => g.id === toGroupId);
    if (!from || !to || from.id === toGroupId) return;
    const item = from.items.find((it) => it.id === itemId);
    const req = { itemId, toGroupId, targetId, opts };
    if (item.inEarlierMonths) setAsk({ ...req, name: item.name, fromName: from.name, toName: to.name });
    else run(req);
  };
  const answer = (scope) => { setAsk(null); run(ask, scope); };
  const question = ask && (
    <ChoiceDialog title={`Move to ${ask.toName} in every month?`} onClose={() => setAsk(null)}
      secondary={{ label: "Every month", onPick: () => answer("all") }}
      primary={{ label: "From this month on", onPick: () => answer("fromMonth") }}>
      "{ask.name}" has history in earlier months. From this month on keeps it in {ask.fromName} there.
    </ChoiceDialog>
  );
  return [move, question];
}

/* The group list the Move button opens, in the shared anchored menu
   (ui/overlays.jsx), which places it, dismisses it and gives focus back. */
function MoveMenu({ anchorRef, groups, itemName, asks, onPick, onClose }) {
  return (
    <AnchoredMenu anchorRef={anchorRef} label={`Move ${itemName} to another group`} onClose={onClose}>
      {(close) => (
        <>
          <div className="eyebrow move-menu-label">Move to</div>
          {groups.map((g, i) => (
            <button key={g.id} type="button" className="move-menu-item" autoFocus={i === 0}
              onClick={() => { onPick(g.id); close(); }}>
              <span className="truncate">{g.name}</span>
              {/* Savings is not a success state, so the marker is quiet rather than
                  green. Matches the neutral Savings badge on the group row. */}
              {g.isSavings && <Icons.plant size={13} className="move-menu-savings" />}
            </button>
          ))}
          {/* The group belongs to the category, not to this month's line. */}
          <div className="move-menu-note">{asks ? "Asks whether earlier months move too" : "Moves it in every month"}</div>
        </>
      )}
    </AnchoredMenu>
  );
}

function EntriesDrawer({ item, group, currency, dispatch, month }) {
  const { toast } = useStore();
  const [amt, setAmt] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  // The full date, so a line whose last entry is 30 Oct starts on 30 Oct.
  const startDate = nextEntryDate(item, month);
  const [date, setDate] = useState(startDate);
  const dayRef = useRef(null);
  const amtRef = useRef(null);
  useEffect(() => { setDate(startDate); }, [startDate]);
  const focusDay = () => requestAnimationFrame(() => {
    if (dayRef.current) { dayRef.current.focus(); dayRef.current.select(); }
  });
  // 'dateOverride' is for Enter pressed in the date field itself, whose new
  // value is not in 'date' yet.
  const add = (dateOverride) => {
    const n = evalMoney(amt);
    if (n === null || n <= 0) { amtRef.current && amtRef.current.focus(); return; }
    dispatch({ type: "addActual", month, groupId: group.id, itemId: item.id, amount: n, name: name.trim(), note: note.trim(), date: dateOverride === undefined ? date : dateOverride });
    setAmt(""); setName(""); setNote(""); focusDay();
  };
  /* Reconciling a statement is the fastest thing anyone does in this app, and a
     fifth confirmation dialog in the middle of it would cost more than the
     occasional slip. The entry is captured before it goes so the toast can put
     it back instead. */
  const remove = (a) => {
    dispatch({ type: "removeActual", month, groupId: group.id, itemId: item.id, id: a.id });
    // A refund came from the bank and is put back by importing again (undo
    // the upload, confirm it again), not by retyping it as a spend.
    if (a.kind === "refund") { toast(`Removed the refund ${a.name ? `"${a.name}"` : ""} from ${item.name}.`, "success"); return; }
    const restore = { amount: a.amount, name: a.name || "", note: a.note || "", date: entryDate(a, month) };
    toast(`Removed ${a.name ? `"${a.name}"` : "entry"} from ${item.name}.`, "success", {
      label: "Undo",
      onAct: () => dispatch({ type: "addActual", month, groupId: group.id, itemId: item.id, ...restore }),
    });
  };
  const amtPreview = isExpr(amt) ? evalMoney(amt) : null;
  return (
    /* .entry-tray, not a bare --board strip: the tray and the item row above
       it share one accent wash so an opened item reads as a single object
       two levels deep, rather than as a row with an unrelated black band
       stuck under it. */
    <div className="fade-in entry-tray">
      {item.actuals.length > 0 && (
        <div className="entry-list">
          {item.actuals.map(a => {
            const refund = a.kind === "refund";
            const meta = refund ? refundOfNote(a) : returnsNote(a, month, (n) => fmt(currency, n));
            return (
            <div key={a.id} className={cx("entry-row", refund && "is-refund")}>
              <div className="entry-fields">
                <DayField date={entryDate(a, month)} monthId={month} title="Date it was spent"
                  onCommit={(d) => dispatch({ type: "updateActual", month, groupId: group.id, itemId: item.id, id: a.id, patch: { spent_on: d } })} />
                <TextInline value={a.name} placeholder="What was it?" col="entryName" label="What this spending entry was for" onCommit={(v) => dispatch({ type: "updateActual", month, groupId: group.id, itemId: item.id, id: a.id, patch: { name: v } })} className="entry-name" />
                <TextInline value={a.note} placeholder="Note" col="entryNote" label="Note for this spending entry" allowEmpty onCommit={(v) => dispatch({ type: "updateActual", month, groupId: group.id, itemId: item.id, id: a.id, patch: { note: v } })} className="entry-note" />
              </div>
              {refund ? (
                /* The bank's amount, not yours to change: it is what the refund nets. */
                <span className="num entry-amount-fixed" title="Refunded: the bank's amount">{fmt(currency, a.amount)}</span>
              ) : (
                <MoneyInput value={a.amount} currency={currency} col="entryAmount" label="Amount spent" onCommit={(v) => dispatch({ type: "updateActual", month, groupId: group.id, itemId: item.id, id: a.id, patch: { amount: v } })} />
              )}
              <div className="entry-action-cell">
                <button className="icon-btn subtle" aria-label={`Remove ${a.name ? `"${a.name}"` : "unnamed"} ${refund ? "refund" : "entry"} of ${fmt(currency, a.amount)} from ${item.name}`} title={refund ? "Remove refund" : "Remove entry"} onClick={() => remove(a)}><Icons.x size={14} /></button>
              </div>
              {meta && <div className="entry-meta" data-entry-meta={a.id}>{meta}</div>}
            </div>
            );
          })}
        </div>
      )}
      <div className="entry-add-row">
        <div className="entry-add-fields">
          <span className="entry-add-label">Add spend</span>
          <DayField date={date} monthId={month} title="Date of this entry" onCommit={setDate} onEnter={add} inputRef={dayRef} autoFocus />
          <input className="tinput entry-add-name" value={name} aria-label="What the spending was for" onChange={(e) => setName(e.target.value)} placeholder="What was it?" onKeyDown={(e) => e.key === "Enter" && add()} />
          <input className="tinput entry-add-note" value={note} aria-label="Note for this spending entry (optional)" onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" onKeyDown={(e) => e.key === "Enter" && add()} />
        </div>
        <div className="entry-amount-cell">
          <input ref={amtRef} className="minput entry-amount-input" aria-label="Amount spent" inputMode="text" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder={`${currency}0.00`} onKeyDown={(e) => e.key === "Enter" && add()} />
          {amtPreview !== null && <FieldChip tight>= {fmt(currency, amtPreview)}</FieldChip>}
        </div>
        {/* Add sits in the actions column, under the entries' remove buttons. */}
        <div className="entry-action-cell">
          <button className="btn btn-sm btn-primary entry-add-btn" onClick={() => add()}><Icons.plus size={14} /> Add</button>
        </div>
      </div>
    </div>
  );
}

function ItemRow({ item, group, currency, dispatch, month, accounts, open, onToggle, onMove, index, count, groups, onMoveToGroup, drag, onDrop }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [grabbed, setGrabbed] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  // A new name waiting on "From this month on" or "Every month", and the key
  // that remounts the name field when the question is cancelled, so it shows
  // the old name again (it only resyncs when the name itself changes).
  const [renameAsk, setRenameAsk] = useState(null);
  const [nameKey, setNameKey] = useState(0);
  const isDragging = !!drag.item && drag.item.id === item.id;
  const isDropTarget = !!drag.overItem && drag.overItem.groupId === group.id
    && drag.overItem.targetId === item.id && !isDragging;
  // Stable identity, not a fresh arrow every render: MoveMenu's dismiss effect
  // depends on this, and an unstable onClose would tear its listeners down and
  // rebuild them on every keystroke elsewhere on the page.
  const closeMoveMenu = useCallback(() => setMoveOpen(false), []);
  const moveBtnRef = useRef(null);
  const otherGroups = (groups || []).filter((g) => g.id !== group.id);
  const actual = itemActual(item);
  const diff = round2(item.allocated - actual);
  const over = diff < -0.005;
  // A line with no earlier month is renamed at once; so is a change of case
  // or spacing, which is the same name. Otherwise the question decides.
  const rename = (name) => {
    if (name === item.name) return;
    if (item.inEarlierMonths && normalizeItemName(name) !== normalizeItemName(item.name)) setRenameAsk(name);
    else dispatch({ type: "renameItem", month, groupId: group.id, itemId: item.id, name });
  };
  const answerRename = (scope) => {
    setRenameAsk(null);
    dispatch({ type: "renameItem", month, groupId: group.id, itemId: item.id, name: renameAsk, scope });
  };
  const cancelRename = () => { setRenameAsk(null); setNameKey((k) => k + 1); };
  return (
    <div
      draggable={grabbed}
      onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = "move"; drag.startItem(group.id, item.id); }}
      onDragEnter={(e) => { e.preventDefault(); drag.overItemAt(group.id, item.id); }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
      /* Only claim the drop when an item is actually being dragged: otherwise
         this is a group drop landing on a row, and it must bubble up to the
         card's own onDrop, which performs the group reorder. */
      onDrop={(e) => {
        if (!drag.item) return;
        e.preventDefault();
        e.stopPropagation();
        onDrop();
      }}
      onDragEnd={() => { setGrabbed(false); drag.endItem(); }}
      className={cx("item-row", index === 0 && "is-first", isDragging && "is-dragging", isDropTarget && "is-drop-target")}>
      <div className="item-row-main">
      {/* A drop in another group moves the category, so it says so here too,
          as the Move menu does. */}
      <DragHandle label={`Reorder ${item.name}, item ${index + 1} of ${count} in ${group.name}`}
        title="Drag to reorder, or onto another group to move it there in every month. Or focus this and press the up and down arrow keys"
        onGrab={() => setGrabbed(true)} onRelease={() => setGrabbed(false)} onMove={onMove} />
      <div className={cx("budget-row", "budget-row-item", open && "budget-row-open")}>
        {/* Laid out as a group header is, with the funding account where the
            header has its icon. */}
        <div className="item-name-cell">
          <div className="item-acct-cell">
            <AccountSelect value={item.account} accounts={accounts} label={`Funding account for ${item.name}`} onChange={(a) => dispatch({ type: "setItemAccount", month, groupId: group.id, itemId: item.id, account: a })} />
          </div>
          <div className="group-name-col">
            {/* The field is as wide as the name, up to the figures, and past
                that ends in an ellipsis. The title is on the wrapper, so the
                full name is still reachable by hover as well as by scrolling
                inside the focused field. The title's second line says what
                nothing on the row does: the name is the category's, so a
                rename reaches every month, or asks first when earlier months
                have it. */}
            <div className="item-name-line">
              <span title={`${item.name}\n${item.inEarlierMonths ? "Renaming it asks whether earlier months change too" : "Renaming it renames it in every month"}`} className="item-name-wrap">
                <TextInline key={nameKey} value={item.name} col="itemName" label="Item name" className="item-name-input group-name-input"
                  autosize onCommit={rename} />
              </span>
              <span className="item-spend-count" title={`${item.actuals.length} spending ${item.actuals.length === 1 ? "entry" : "entries"}`}>{item.actuals.length}</span>
            </div>
            <div className="item-bar-line">
              <div className="group-bar"><MiniBar actual={actual} allocated={item.allocated} /></div>
              {/* What is left of the plan, or by how much it was passed. */}
              {item.allocated > 0 || actual > 0 ? (
                <span className={cx("item-left num", actual > item.allocated + 0.001 && "is-over")}>
                  {actual > item.allocated + 0.001
                    ? `${fmt(currency, actual - item.allocated, { cents: false })} over`
                    : `${fmt(currency, item.allocated - actual, { cents: false })} left`}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        {/* Actual over allocated, in one cell across the two money columns. */}
        <div className="item-money">
          {/* Named explicitly: read from its contents it announces as
              "$120.00 3, button", which says nothing about which item it opens. */}
          <button onClick={onToggle} title="View / add spending entries" aria-expanded={open}
            aria-label={`${fmt(currency, actual)} spent on ${item.name} in ${item.actuals.length} ${item.actuals.length === 1 ? "entry" : "entries"}`}
            className={cx("item-spend-btn", open && "is-open")}>
            <span className={cx("num item-spend-amt", actual > item.allocated + 0.001 && "is-over")}>{fmt(currency, actual)}</span>
          </button>
          <div id={allocFieldId(item.id)}>
            <MoneyInput value={item.allocated} currency={currency} col="allocated" label={`Allocated for ${item.name}`}
              onCommit={(v) => dispatch({ type: "updateAllocated", month, groupId: group.id, itemId: item.id, value: v })} />
          </div>
        </div>
        <div className={cx("row-actions row-actions-column", moveOpen && "is-open")}>
          <button className="icon-btn row-icon is-delete" aria-label={`Delete item ${item.name} from this month`} title="Delete item (this month only)" onClick={() => setConfirmDelete(true)}><Icons.trash size={16} /></button>
          {/* No aria-haspopup: its non-false values are all synonyms for menu,
              listbox, tree, grid or dialog (WAI-ARIA), and this disclosure
              reveals a labelled group of buttons, none of those. "true" is not
              the neutral option it looks like, it is the legacy synonym for
              "menu". The APG disclosure pattern is aria-expanded alone. */}
          <button ref={moveBtnRef} className="icon-btn row-icon is-move" disabled={otherGroups.length === 0}
            aria-expanded={moveOpen}
            aria-label={otherGroups.length === 0
              ? `Move ${item.name} to another group. Unavailable: no other group in this month.`
              : `Move ${item.name} to another group`}
            title={otherGroups.length === 0 ? "No other group to move this item to"
              : item.inEarlierMonths ? "Move to another group" : "Move to another group, in every month"}
            onClick={() => setMoveOpen((o) => !o)}><Icons.move size={16} /></button>
          {moveOpen && (
            <MoveMenu anchorRef={moveBtnRef} groups={otherGroups} itemName={item.name} asks={item.inEarlierMonths}
              onPick={(toGroupId) => onMoveToGroup(toGroupId)}
              onClose={closeMoveMenu} />
          )}
        </div>
      </div>
      </div>
      <Collapse open={open}><EntriesDrawer item={item} group={group} currency={currency} dispatch={dispatch} month={month} /></Collapse>
      {renameAsk !== null && (
        <ChoiceDialog title="Rename in every month?" onClose={cancelRename}
          secondary={{ label: "Every month", onPick: () => answerRename("all") }}
          primary={{ label: "From this month on", onPick: () => answerRename("fromMonth") }}>
          "{item.name}" has history in earlier months. From this month on keeps that name there.
        </ChoiceDialog>
      )}
      {confirmDelete && (
        <ConfirmDialog title={`Delete "${item.name}"?`} width={440}
          confirmLabel="Delete item" icon={<Icons.trash size={15} />}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => { dispatch({ type: "deleteItem", month, groupId: group.id, itemId: item.id }); setConfirmDelete(false); }}>
          This removes the item from this month only. {item.actuals.length > 0 ? `Its ${item.actuals.length} spending ${item.actuals.length === 1 ? "entry" : "entries"} will be deleted too.` : ""} Other months are not affected.
        </ConfirmDialog>
      )}
    </div>
  );
}

function AddItemSearch({ month, groupId, currency, dispatch, onClose, itemCount }) {
  const { reusableItems } = useStore();
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [saving, setSaving] = useState(false);
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  // Candidates come from SQL (items in other months not present in this one).
  // Debounced: 'live' already keeps results in order, but a query per keystroke
  // is still N queries for an N-character term.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      reusableItems(query)
        .then((c) => { if (live) setCandidates(c); })
        .catch((err) => { if (live) { setCandidates([]); console.error("[reusableItems]", err); } });
    }, 140);
    return () => { live = false; clearTimeout(timer); };
  }, [reusableItems, query]);
  const exact = candidates.find(c => normalizeItemName(c.name) === normalizeItemName(query));
  const trimmed = query.trim();
  useEffect(() => {
    const handlePointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) onClose();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [onClose]);
  /* Closing on the click would unmount the typed name before the write is
     known to have landed, so the panel waits for the store's answer: the item
     is really in the group by the time this resolves, and a refusal hands the
     text back rather than losing it behind the error toast. */
  const submit = async (action) => {
    setSaving(true);
    const { ok } = await dispatch(action);
    setSaving(false);
    if (ok) { setQuery(""); onClose(); return; }
    if (inputRef.current) inputRef.current.focus();
  };
  const selectCandidate = (candidate) => {
    submit({ type: "addItem", month, groupId, categoryId: candidate.categoryId, name: candidate.name, allocated: candidate.allocated, account: candidate.account });
  };
  const createItem = () => {
    if (!trimmed) { onClose(); return; }
    if (exact) { selectCandidate(exact); return; }
    submit({ type: "addItem", month, groupId, name: trimmed });
  };
  const shown = candidates.slice(0, 7);
  return (
    <div ref={rootRef} className={cx("add-item-panel", itemCount === 0 && "is-first")}>
      <div className="add-item-controls">
        <input autoFocus ref={inputRef} className="tinput add-item-input" value={query} aria-label="Search previous items, or type a new item name" onChange={(e) => setQuery(e.target.value)} placeholder="Search previous items or type new..."
          onKeyDown={(e) => {
            if (e.key === "Enter" && !saving) createItem();
            if (e.key === "Escape") { setQuery(""); onClose(); }
          }} />
        <button className="btn btn-sm btn-primary" disabled={saving} onMouseDown={(e) => e.preventDefault()} onClick={createItem}>
          {saving ? "Adding…" : exact ? "Add existing" : "Create item"}
        </button>
      </div>
      <div className="add-item-results">
        {shown.length > 0 ? shown.map((candidate) => (
          <button key={candidate.categoryId} type="button" disabled={saving}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => selectCandidate(candidate)}
            className="picker-option add-item-option">
            <span className="picker-option-text">
              <span className="picker-option-name truncate">{candidate.name}</span>
              <span className="add-item-sub truncate">{candidate.groupName} - {candidate.monthLabel}</span>
            </span>
            <span className="num add-item-amt">{fmt(currency, candidate.allocated, { cents: false })}</span>
          </button>
        )) : (
          <div className="add-item-empty">
            {trimmed ? "No previous item matches this search." : "Search items from previous months that are not in this month."}
          </div>
        )}
      </div>
    </div>
  );
}

function GroupCard({ group, groups, currency, dispatch, month, accounts, drag }) {
  const alloc = groupAllocated(group), actual = groupActual(group);
  const diff = round2(alloc - actual);
  // Same half-penny tolerance the item rows use, so a group and the item
  // inside it can never disagree about whether they are over.
  const over = diff < -0.005;
  const [addingItem, setAddingItem] = useState(false);
  const [grabbed, setGrabbed] = useState(false);
  const [openItems, setOpenItems] = useState(() => new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cardRef = useRef(null);
  const isDragging = drag.group === group.id;
  // The group the dragged one would swap places with.
  const isSwapTarget = !!drag.group && !!drag.overGroup && drag.overGroup.swap === group.id;
  const column = columnOf(group);
  const colGroups = groupColumns(groups)[column];
  const colIndex = colGroups.findIndex((g) => g.id === group.id);
  const side = COLUMN_NAMES[column];
  /* The middle of the card swaps; its top edge goes before it, and its bottom
     edge before the card under it, or at the column's end. */
  const groupDropAt = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const edge = Math.min(DROP_EDGE, r.height / 4);
    let target = { swap: group.id };
    if (e.clientY < r.top + edge) target = { column, beforeId: group.id };
    else if (e.clientY > r.bottom - edge) {
      const next = colGroups[colIndex + 1];
      target = { column, beforeId: next ? next.id : null };
    }
    return groupDropTarget(groups, drag.group, target);
  };
  const [moveItemToGroup, moveQuestion] = useMoveItem(month, dispatch, groups);
  // A group takes its items and their spending with it - count both so the
  // confirm can say exactly what is about to go.
  const itemCount = group.items.length;
  const entryCount = group.items.reduce((n, it) => n + it.actuals.length, 0);
  const toggleItem = (itemId) => setOpenItems(prev => {
    const next = new Set(prev);
    next.has(itemId) ? next.delete(itemId) : next.add(itemId);
    return next;
  });
  useEffect(() => {
    if (openItems.size === 0) return;
    const handlePointerDown = (event) => {
      if (cardRef.current && !cardRef.current.contains(event.target)) setOpenItems(new Set());
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [openItems]);
  /* A drop on a row is a reorder within this group, and from another group a
     move that lands exactly where the drop-line was drawn. */
  const dropOnItem = (targetId) => {
    const dragItem = drag.item;
    if (dragItem) {
      if (dragItem.groupId === group.id) {
        if (dragItem.id !== targetId) dispatch({ type: "reorderItem", month, groupId: group.id, itemId: dragItem.id, targetId });
      } else {
        moveItemToGroup(dragItem.id, group.id, targetId);
      }
    }
    drag.endItem();
  };
  /* A drop on the header or the footer appends. The header is what makes a
     COLLAPSED group droppable, since it is all such a group renders. */
  const dropOnGroup = () => {
    if (drag.item && drag.item.groupId !== group.id) moveItemToGroup(drag.item.id, group.id, null);
    drag.endItem();
  };
  const appendHere = !!(drag.item && drag.item.groupId !== group.id && drag.overItem
    && drag.overItem.groupId === group.id && drag.overItem.targetId === null);
  /* Attached to the header and footer specifically, never to the whole card: a
     card-level dragover fires on every mouse move over a row and would wipe out
     the targetId that row's own dragenter has just set. */
  const appendTargetProps = {
    onDragOver: (e) => {
      if (!drag.item) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      drag.overItemAt(group.id, null);
    },
    onDrop: (e) => {
      if (!drag.item) return;
      e.preventDefault();
      e.stopPropagation();
      dropOnGroup();
    },
  };
  /* Keyboard reordering. The row keeps its React key, so the browser moves the
     same node and the handle keeps focus across the write. */
  const moveItem = (itemId, dir) => {
    const from = group.items.findIndex(it => it.id === itemId);
    if (from < 0) return;
    const target = group.items[from + dir];
    const name = group.items[from].name;
    if (!target) { announce(`${name} is already ${dir < 0 ? "first" : "last"} in ${group.name}.`); return; }
    dispatch({ type: "reorderItem", month, groupId: group.id, itemId, targetId: target.id });
    announce(`${name} moved to position ${from + dir + 1} of ${group.items.length} in ${group.name}.`);
  };
  // Up and down: one place within its column.
  const moveGroup = (dir) => {
    const target = colIndex < 0 ? null : colGroups[colIndex + dir];
    if (!target) { announce(`${group.name} is already ${dir < 0 ? "first" : "last"} in the ${side} column.`); return; }
    dispatch({ type: "reorderGroup", month, groupId: group.id, targetId: target.id, after: dir > 0 });
    announce(`${group.name} moved to position ${colIndex + dir + 1} of ${colGroups.length} in the ${side} column.`);
  };
  /* Left and right: to the other column, at the same position or its end.
     The card remounts under the other column, so the handle takes focus back
     once the month has been read again. */
  const moveAcross = (dir) => {
    const to = dir < 0 ? 0 : 1;
    if (to === column) { announce(`${group.name} is already in the ${COLUMN_NAMES[to]} column.`); return; }
    const other = groupColumns(groups)[to];
    const before = other[colIndex] || null;
    Promise.resolve(dispatch({ type: "moveGroup", month, groupId: group.id, column: to, beforeId: before ? before.id : null }))
      .then(() => requestAnimationFrame(() => {
        const card = document.getElementById(groupCardId(group.id));
        const handle = card && card.querySelector(".group-head-handle");
        if (handle) handle.focus();
      }));
    announce(`${group.name} moved to the ${COLUMN_NAMES[to]} column, position ${before ? colIndex + 1 : other.length + 1} of ${other.length + 1}.`);
  };
  return (
    <div ref={cardRef} id={groupCardId(group.id)} data-group-id={group.id} className={cx("panel is-raised fade-in group-card", group.isSavings && "is-savings", over && "is-over", isSwapTarget && "is-swap-target", isDragging && "is-dragging")} draggable={grabbed}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; drag.startGroup(group.id); }}
      /* A group dragged over a card is the card's to place, not the column's. */
      onDragOver={(e) => {
        e.preventDefault();
        if (!drag.group) return;
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        drag.overGroupAt(groupDropAt(e));
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (!drag.group) { drag.endGroup(); return; }
        e.stopPropagation();
        drag.dropGroup(groupDropAt(e));
      }}
      onDragEnd={() => { setGrabbed(false); drag.endGroup(); }}>
      <div className="group-head-row">
      {/* 'is-collapsed' is what tells the stylesheet this handle is the card's
          bottom-left corner as well as its top-left one: a collapsed group
          renders nothing below its header. */}
      <DragHandle label={`Reorder group ${group.name}, ${colIndex + 1} of ${colGroups.length} in the ${side} column`}
        title="Drag onto a group to swap the two, or between groups to move it there. Or focus this: up and down move it in its column, left and right to the other column"
        className={cx("drag-handle-group group-head-handle", over && "is-over", group.isSavings && "is-savings", group.collapsed && "is-collapsed")}
        onGrab={() => setGrabbed(true)} onRelease={() => setGrabbed(false)} onMove={moveGroup} onAcross={moveAcross} />
      {/* .group-head is the page's one washed band: it makes a group header
          read as a header rather than as the darkest, and so apparently
          deepest, strip in its own card. A drop target still overrides it -
          that is a live drag affordance and has to win over a resting
          surface. */}
      <div {...appendTargetProps} className={cx("budget-row group-head", over && "is-over", group.isSavings && "is-savings", group.collapsed && "is-collapsed", appendHere && "is-append-target")}>
        <div className="group-name-cell">
          <button className={cx("icon-btn group-toggle", group.collapsed && "is-collapsed")} aria-expanded={!group.collapsed} aria-label={group.collapsed ? `Expand ${group.name}` : `Collapse ${group.name}`} onClick={() => dispatch({ type: "toggleCollapse", month, groupId: group.id })}><Icons.down size={16} /></button>
          <GroupIconPicker group={group} onChange={(patch) => dispatch({ type: "setGroupIcon", month, groupId: group.id, patch })} />
          <div className="group-name-col">
            <div className="group-name-line">
              <span title={group.name} className="group-name-wrap">
                <TextInline value={group.name} col="groupName" label="Group name" onCommit={(v) => dispatch({ type: "renameGroup", month, groupId: group.id, name: v })} className="group-name-input" autosize />
              </span>
            </div>
            <div className="group-bar"><MiniBar actual={actual} allocated={alloc} /></div>
          </div>
        </div>
        {/* One figure over the other, across the two money columns the items
            below still keep apart: what was spent, and what was allocated. */}
        <div className="group-money">
          <div className={cx("num group-actual", over && "is-over")} title="Actual">{fmt(currency, actual, { cents: false })}</div>
          <div className="num group-alloc" title="Allocated"><span className="sr-only">Allocated </span>{fmt(currency, alloc, { cents: false })}</div>
        </div>
        <div className="row-actions row-actions-column">
          <button className={cx("icon-btn row-icon is-savings", group.isSavings && "is-on")} aria-pressed={group.isSavings} aria-label={group.isSavings ? `Unmark ${group.name} as a savings group` : `Mark ${group.name} as a savings group`} title={group.isSavings ? "Unmark as savings" : "Mark as savings group"} onClick={() => dispatch({ type: "setSavings", month, groupId: group.id, value: !group.isSavings })}><Icons.plant size={16} /></button>
          <button className="icon-btn row-icon is-delete" aria-label={`Remove group ${group.name} from this month`} title="Remove group (this month only)" onClick={() => setConfirmDelete(true)}><Icons.trash size={16} /></button>
        </div>
      </div>
      </div>
      <Collapse open={!group.collapsed}>
        <div>
          {group.items.length === 0 && !addingItem && (
            <div {...appendTargetProps} className={cx("group-empty", appendHere && "is-append-target")}>No items yet.</div>
          )}
          {group.items.map((it, itemIndex) => (
            <ItemRow key={it.id} item={it} group={group} currency={currency} dispatch={dispatch} month={month} accounts={accounts}
              open={openItems.has(it.id)}
              onToggle={() => toggleItem(it.id)}
              index={itemIndex}
              count={group.items.length}
              onMove={(dir) => moveItem(it.id, dir)}
              groups={groups}
              onMoveToGroup={(toGroupId) => moveItemToGroup(it.id, toGroupId, null, { restoreFocus: true })}
              drag={drag}
              onDrop={() => dropOnItem(it.id)} />
          ))}
          {addingItem ? (
            <AddItemSearch month={month} groupId={group.id} currency={currency} dispatch={dispatch} itemCount={itemCount} onClose={() => setAddingItem(false)} />
          ) : (
            <div {...appendTargetProps} className={cx("group-foot", appendHere && "is-append-target")}>
              <button className="btn btn-ghost btn-sm group-add-btn" onClick={() => setAddingItem(true)}><Icons.plus size={14} /> Add item</button>
            </div>
          )}
        </div>
      </Collapse>
      {moveQuestion}
      {confirmDelete && (
        <ConfirmDialog title={`Remove "${group.name}" from this month?`}
          confirmLabel="Remove group" icon={<Icons.trash size={15} />}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => { dispatch({ type: "deleteGroup", month, groupId: group.id }); setConfirmDelete(false); }}>
          {/* Groups are shared by every month, and each month adopts the ones
              it shows: this un-adopts it here and nowhere else. */}
          {itemCount === 0
            ? "Nothing in this month is in it."
            : <>This deletes its {itemCount} {itemCount === 1 ? "item" : "items"}
              {entryCount > 0 ? <> and their {entryCount} spending {entryCount === 1 ? "entry" : "entries"}</> : null} from this month only.</>}
          {" "}Other months keep the group and everything in it. Add group brings it back to this month.
        </ConfirmDialog>
      )}
    </div>
  );
}

/* ---- new month modal ---------------------------------------------------- */
function NewMonthModal({ onClose, dispatch }) {
  const { state, getMonth } = useStore();
  const lastId = state.order[state.order.length - 1];
  const targetId = nextMonthId(lastId);
  const lbl = monthLabel(targetId);
  const prevLbl = monthLabel(lastId);
  const hasPrev = !!lastId;
  const [copy, setCopy] = useState(true);
  const [copyIncome, setCopyIncome] = useState(true);
  // The source (latest) month may not be the cached active one - fetch it for counts.
  const [prev, setPrev] = useState(null);
  useEffect(() => {
    let live = true;
    if (lastId) {
      getMonth(lastId)
        .then((m) => { if (live) setPrev(m); })
        // The counts are a nicety; failing to read them must not take the
        // dialog down with them.
        .catch((err) => { if (live) { setPrev(null); console.error("[getMonth]", err); } });
    }
    return () => { live = false; };
  }, [lastId, getMonth]);
  const prevGroups = prev ? prev.groups.length : 0;
  const prevItems = prev ? prev.groups.reduce((a, g) => a + g.items.length, 0) : 0;
  const create = () => { dispatch({ type: "createMonth", id: targetId, copyFrom: copy ? lastId : null, copyIncome: copy && copyIncome }); onClose(); };
  return (
    <Modal onClose={onClose} width={500}>
      <h3>Start {lbl.mo} {lbl.yr}</h3>
      <p>Create the next month's budget{hasPrev ? ` by carrying over your structure from ${prevLbl.short}.` : "."}</p>
      {hasPrev && (
        /* Real radios, because this is the only decision the dialog exists to
           make and it has to be answerable from the keyboard. The card is not
           a <label> - the "also copy income" checkbox nests inside it, and a
           label inside a label belongs to nothing in particular. */
        <div role="radiogroup" aria-label="What to put in the new month" className="copy-opts">
          <div className={cx("copy-opt", copy && "is-on")} onClick={() => setCopy(true)}>
            {/* Focusable but not seen: the drawn radio beside it is the visible
                one. .sr-only rather than display:none or visibility:hidden,
                which would take it out of the tab order and out of Modal's
                focus trap. Same for the second card below. */}
            <input type="radio" id="new-month-copy" name="new-month-source" checked={copy} className="sr-only"
              onChange={() => setCopy(true)} />
            <div aria-hidden="true" className={cx("copy-radio", copy && "is-on")}>{copy && <Icons.check size={13} />}</div>
            <div>
              <label htmlFor="new-month-copy" className="copy-opt-title">Copy structure from {prevLbl.short}</label>
              <div className="copy-opt-sub">{prevGroups} groups · {prevItems} items · allocated amounts. Spending starts fresh at zero.</div>
              {copy && (
                <label className="copy-opt-extra">
                  <input type="checkbox" checked={copyIncome} onChange={(e) => setCopyIncome(e.target.checked)} /> Also copy income amounts
                </label>
              )}
            </div>
          </div>
          <div className={cx("copy-opt", !copy && "is-on")} onClick={() => setCopy(false)}>
            <input type="radio" id="new-month-empty" name="new-month-source" checked={!copy} className="sr-only"
              onChange={() => setCopy(false)} />
            <div aria-hidden="true" className={cx("copy-radio", !copy && "is-on")}>{!copy && <Icons.check size={13} />}</div>
            <div>
              <label htmlFor="new-month-empty" className="copy-opt-title">Start empty</label>
              <div className="copy-opt-sub">A blank month with no groups. Add the ones you want, from your existing groups or new ones.</div>
            </div>
          </div>
        </div>
      )}
      <div className="new-month-actions">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={create}><Icons.plus size={15} /> Create {lbl.mo}</button>
      </div>
      <div className="new-month-note">
        <Icons.check size={13} /> The new month is fully independent - edits here never change past months.
      </div>
    </Modal>
  );
}

/* ---- Add group ----------------------------------------------------------
   Groups are global; a month shows the ones it has adopted. The field offers
   the groups this month has not adopted yet, filtered as you type: picking
   one adopts it here (the same group, not a namesake), and a name that is not
   on the list makes a new group for this month. A combobox in the APG's
   "list autocomplete" pattern: focus stays in the field, the arrow keys move
   a highlight that aria-activedescendant names, Enter takes the highlight or
   else the typed name, and Escape closes the list and then the field.

   The closed button and the open field's button carry the same icon and
   label, so the control is one height in both states (the field is stretched
   to the button's height rather than setting its own). */
function AddGroupControl({ month, dispatch }) {
  const { unadoptedGroups } = useStore();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState([]);
  const [listOpen, setListOpen] = useState(true);
  const [hi, setHi] = useState(-1);
  const listId = useRef(`add-group-${Math.random().toString(36).slice(2, 8)}`).current;

  // Read when the field opens, so a group adopted or dropped since is right.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    unadoptedGroups()
      .then((list) => { if (live) setGroups(list || []); })
      .catch((err) => { if (live) { setGroups([]); console.error("[unadoptedGroups]", err); } });
    return () => { live = false; };
  }, [open, month, unadoptedGroups]);

  const key = normalizeItemName(query);
  const shown = groups.filter((g) => normalizeItemName(g.name).includes(key));
  const expanded = listOpen && shown.length > 0;

  const close = () => { setOpen(false); setQuery(""); setHi(-1); setListOpen(true); };
  const add = (name) => {
    const clean = name.trim();
    close();
    if (clean) dispatch({ type: "addGroup", month, name: clean });
  };
  const type = (v) => { setQuery(v); setListOpen(true); setHi(-1); };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!listOpen) { setListOpen(true); return; }
      if (shown.length) setHi((h) => Math.min(h + 1, shown.length - 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (expanded) setHi((h) => Math.max(h - 1, -1));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      add(expanded && hi >= 0 && shown[hi] ? shown[hi].name : query);
      return;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      if (expanded) { setListOpen(false); setHi(-1); } else close();
    }
  };

  if (!open) {
    return (
      <button className="btn btn-sm add-group-btn" onClick={() => setOpen(true)}>
        <Icons.plus size={14} /> Add group
      </button>
    );
  }
  return (
    <div className="new-group-row">
      <div className="new-group-combo">
        <input autoFocus className="tinput new-group-input" value={query} role="combobox"
          aria-label="Group name: pick one you already use, or type a new one"
          aria-expanded={expanded} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={expanded && hi >= 0 ? `${listId}-${hi}` : undefined}
          placeholder="Group name (e.g. Healthcare)…" autoComplete="off"
          onChange={(e) => type(e.target.value)} onKeyDown={onKeyDown} onBlur={() => add(query)} />
        {expanded && (
          <div id={listId} role="listbox" aria-label="Groups this month does not have yet" className="new-group-list">
            {shown.map((g, idx) => (
              <div key={g.id} id={`${listId}-${idx}`} role="option" aria-selected={idx === hi}
                className={cx("picker-option new-group-option", idx === hi && "is-active")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(g.name)}>
                <span className="picker-option-text">
                  <span className="picker-option-name truncate">{g.name}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      <button className="btn btn-sm btn-primary add-group-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => add(query)}>
        <Icons.plus size={14} /> Add group
      </button>
    </div>
  );
}

export { AddGroupControl, Collapse, GroupBoard, GroupCard, NewMonthModal, useBudgetDrag, allocFieldId, focusAllocated };
