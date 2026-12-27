/* ============================================================
   Overlays: the things that float above the page and take the keyboard with
   them. A dialog that can be tabbed out of is a dialog that has not really
   opened, so the trap, the initial focus and the focus restore are as much a
   part of these as the veil is - all three via useFocusTrap, which the Wallet
   sheet takes as well.
   ============================================================ */
import { useCallback, useEffect, useState, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from './hooks.js';
import { Icons } from './icons.jsx';

function Modal({ children, onClose, width, label }) {
  const boxRef = useRef(null);
  const titleId = useRef(`modal-title-${Math.random().toString(36).slice(2, 9)}`).current;
  const [titledBy, setTitledBy] = useState(null);

  // The name of a dialog is its title, not its contents. Rather than ask every
  // caller to label its dialog, find the heading each one already renders and
  // point at that; before paint, so the name is right the first time it is read.
  useLayoutEffect(() => {
    if (label) return;
    const h = boxRef.current && boxRef.current.querySelector("h1,h2,h3,h4");
    if (!h) return;
    if (!h.id) h.id = titleId;
    setTitledBy(h.id);
  }, [label, titleId, children]);

  useFocusTrap(boxRef, onClose);

  return (
    <div className="modal-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={boxRef} className="modal" role="dialog" aria-modal="true"
        aria-label={label || (titledBy ? undefined : "Dialog")} aria-labelledby={label ? undefined : titledBy || undefined}
        style={width ? { width } : undefined}>
        {children}
      </div>
    </div>
  );
}

/* ---- confirmation ------------------------------------------------------- */
/* One shape for every destructive action, so the guarantee a user learns from
   deleting an item holds when they delete a group, an account, or a member. */
function ConfirmDialog({ title, children, confirmLabel, onConfirm, onClose, busy, icon, width = 460 }) {
  return (
    <Modal onClose={busy ? () => {} : onClose} width={width}>
      <h3>{title}</h3>
      <p>{children}</p>
      {/* Cancel takes focus, never the destructive button: a stray Enter on an
          unexpected dialog must not be the thing that deletes the data. */}
      <div className="dialog-actions">
        <button className="btn btn-ghost" data-autofocus onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-danger" onClick={onConfirm} disabled={busy}>
          {icon}{busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/* ---- a question with two answers ----------------------------------------
   For a change that can be made two ways, neither of them destructive: which
   months a rename or a move of a budget line reaches. Cancel is first and
   takes focus, as in ConfirmDialog, so a stray Enter changes nothing; then
   the other answer as a secondary button; then 'primary', the one the
   question recommends, as the filled one at the end of the row. */
function ChoiceDialog({ title, children, primary, secondary, onClose, width = 460 }) {
  return (
    <Modal onClose={onClose} width={width}>
      <h3>{title}</h3>
      <p>{children}</p>
      <div className="dialog-actions">
        <button className="btn btn-ghost" data-autofocus onClick={onClose}>Cancel</button>
        <button className="btn" onClick={secondary.onPick}>{secondary.label}</button>
        <button className="btn btn-primary" onClick={primary.onPick}>{primary.label}</button>
      </div>
    </Modal>
  );
}

/* ---- the sheet ----------------------------------------------------------
   The third overlay shape: a centred surface capped at 1120px, holding a
   screen's worth of work rather than a question. The Wallet and the upload
   are the two things that open one, and they share this drawing so the veil,
   the keyframe, the focus trap and the close button stay one object.

   `head` is the caller's identity block (and anything that sits beside it);
   the close button is always the last thing in the head, named by
   `closeLabel`. The sheet sits inside the veil so the veil can centre it; the
   target check is what keeps a click that lands on the sheet itself from
   reaching the veil's own handler and closing it.

   `resize` is for a drawer down the right edge: { key, width, min }. Its left
   edge drags, and the width is remembered under `key`. */
function Sheet({ label, head, foot, closeLabel, onClose, className, resize, children }) {
  const boxRef = useRef(null);
  const [width, setWidth] = useState(() => savedWidth(resize));
  useFocusTrap(boxRef, onClose);
  return (
    <div className="sheet-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside ref={boxRef} className={className ? `sheet ${className}` : "sheet"} role="dialog" aria-modal="true" aria-label={label}
        style={resize ? { "--sheet-w": `${width}px` } : undefined}>
        <div className="sheet-head">
          {head}
          <button className="icon-btn sheet-close" onClick={onClose} aria-label={closeLabel} title="Close"><Icons.x size={18} /></button>
        </div>
        <div className="sheet-body">{children}</div>
        {foot && <div className="sheet-foot">{foot}</div>}
        {/* Last, so opening the sheet still puts focus on its first control. */}
        {resize && <ResizeEdge resize={resize} width={width} onWidth={setWidth} />}
      </aside>
    </div>
  );
}

/* ---- a drawer's width ----------------------------------------------------
   Kept in localStorage: it suits this screen, not the budget, so it has no
   place in the database or its backups. Whatever is stored, the drawer stays
   between its own minimum and the window less a strip of the page behind. */
const PAGE_STRIP = 56, KEY_STEP = 24;
const widthKey = (key) => `hb.panel-width.${key}`;
const maxWidth = (min) => Math.max(min, window.innerWidth - PAGE_STRIP);
const clampWidth = (w, { min }) => Math.round(Math.max(min, Math.min(maxWidth(min), w)));
function savedWidth(resize) {
  if (!resize) return null;
  let saved = NaN;
  try { saved = parseInt(localStorage.getItem(widthKey(resize.key)), 10); } catch { /* the default will do */ }
  return Number.isFinite(saved) ? clampWidth(saved, resize) : resize.width;
}

/* The drawer's left edge: drag it, or focus it and use the left and right
   arrows. A double-click goes back to the width it came with. */
function ResizeEdge({ resize, width, onWidth }) {
  const from = useRef(null);
  const save = (w) => {
    try {
      if (w == null) localStorage.removeItem(widthKey(resize.key));
      else localStorage.setItem(widthKey(resize.key), String(w));
    } catch { /* it still holds until the drawer closes */ }
  };
  const drop = () => { if (from.current) save(width); from.current = null; };
  return (
    <div className="sheet-edge" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Panel width"
      aria-valuenow={width} aria-valuemin={resize.min} aria-valuemax={maxWidth(resize.min)}
      title="Drag to resize, double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        // The width on screen, which a window made smaller may have cut.
        from.current = { x: e.clientX, width: e.currentTarget.parentElement.offsetWidth };
      }}
      onPointerMove={(e) => { if (from.current) onWidth(clampWidth(from.current.width + from.current.x - e.clientX, resize)); }}
      onPointerUp={drop} onPointerCancel={drop}
      onDoubleClick={() => { onWidth(resize.width); save(null); }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? KEY_STEP : e.key === "ArrowRight" ? -KEY_STEP : 0;
        if (!step) return;
        e.preventDefault();
        const next = clampWidth(width + step, resize);
        onWidth(next);
        save(next);
      }} />
  );
}

/* ---- the anchored menu --------------------------------------------------
   A short list of buttons that opens from a button: Move to another group on
   the budget, a row's other options on the upload review. Portalled and
   fixed, because a group card or the sheet clips its children, so a popover
   drawn inside the row would be cut off at the edge. It starts off-screen and
   is placed after measuring, so it never flashes in the wrong spot: under
   the anchor, right-aligned to it, or above when there is no room below.

   `children` is a function given `close`, which closes the menu and gives
   focus back to the anchor when focus was inside it. `className` adds to
   .move-menu (the upload's sits above the sheet).

   `menu` makes it a real ARIA menu (the month's "…" actions): role="menu",
   the caller's buttons carry role="menuitem", the arrow keys and Home/End
   move between them, and Tab closes it back onto the anchor. Without it the
   list stays a plain group of buttons, walked with Tab. */
function AnchoredMenu({ anchorRef, label, onClose, className, menu, children }) {
  const ref = useRef(null);
  const placedAt = useRef(null);
  const [pos, setPos] = useState({ top: -9999, left: -9999 });
  useLayoutEffect(() => {
    const btn = anchorRef.current, menu = ref.current;
    if (!btn || !menu) return;
    const a = btn.getBoundingClientRect(), m = menu.getBoundingClientRect();
    placedAt.current = { top: a.top, left: a.left };
    const left = Math.max(8, Math.min(a.right - m.width, window.innerWidth - m.width - 8));
    const below = a.bottom + 6;
    const top = below + m.height > window.innerHeight - 8 ? Math.max(8, a.top - 6 - m.height) : below;
    setPos({ top, left });
  }, [anchorRef]);
  // Closing just unmounts the portal, and the DOM node that currently holds
  // focus (an autoFocused or arrowed-to menu item) goes with it, dropping the
  // keyboard/screen-reader user on <body> with no reachable position. Focus
  // only comes back to the anchor when it was still inside the menu at the
  // moment of closing: an outside click has, by then, usually already moved
  // focus to whatever the user just clicked, and reclaiming it here would
  // yank it back away from that control.
  const close = useCallback(() => {
    if (anchorRef.current && ref.current && ref.current.contains(document.activeElement)) {
      anchorRef.current.focus();
    }
    onClose();
  }, [anchorRef, onClose]);
  useEffect(() => {
    // The anchor is excluded so its own click toggles the menu shut once,
    // rather than closing here and reopening on the button's handler.
    const onPointerDown = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      if (anchorRef.current && anchorRef.current.contains(e.target)) return;
      close();
    };
    // Fixed position cannot follow a scroll or a resize, so either dismisses
    // it, EXCEPT a scroll that originates inside the menu's own list
    // (.move-menu is 'overflow-y: auto' past nine or so items): 'e.target' is
    // the scrolled element for that case and 'document' for a page scroll, so
    // a contains() check tells the two apart. A scroll that left the anchor
    // where it was is ignored too: scroll events arrive a frame late, so one
    // from just before the menu opened (focus going back to a button, say)
    // would otherwise close it as it appears.
    const onScroll = (e) => {
      if (ref.current && ref.current.contains(e.target)) return;
      const a = anchorRef.current && anchorRef.current.getBoundingClientRect();
      const at = placedAt.current;
      if (a && at && Math.abs(a.top - at.top) < 1 && Math.abs(a.left - at.left) < 1) return;
      close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [anchorRef, close]);
  // The menu role's keyboard contract, only when `menu` claims the role.
  const onMenuKey = (e) => {
    if (e.key === "Tab") { e.preventDefault(); close(); return; }
    const list = [...ref.current.querySelectorAll('[role="menuitem"]:not(:disabled)')];
    if (!list.length) return;
    const at = list.indexOf(document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    list[(next + list.length) % list.length].focus();
  };
  return createPortal(
    // By default a plain labelled group of buttons, not role="menu": the list
    // is walked with Tab like any other button group. Claiming the menu role
    // without its arrow-key contract is worse than not claiming it, so only
    // `menu` claims it, and onMenuKey is that contract.
    // Escape stops here, so it closes the menu and not a sheet behind it.
    <div ref={ref} className={className ? `move-menu ${className}` : "move-menu"} role={menu ? "menu" : "group"} aria-label={label}
      style={{ top: pos.top, left: pos.left }}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.stopPropagation(); close(); return; }
        if (menu) onMenuKey(e);
      }}>
      {children(close)}
    </div>,
    document.body
  );
}

export { Modal, ConfirmDialog, ChoiceDialog, Sheet, AnchoredMenu };
