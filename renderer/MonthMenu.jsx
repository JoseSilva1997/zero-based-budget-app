/* ============================================================
   The month's "…" menu, after the From/To dates in the top bar.

   Delete month used to be a labelled button beside Wallet and New month, and
   its width was what pushed the top bar onto two rows. It is rare and
   destructive, so it sits one click deeper, beside the month it deletes. The
   item is drawn in the failure ramp (.move-menu-item.is-danger): louder than
   the grey trash icons on rows, because what goes is a whole month.

   The button only exists while the month can be deleted (more than one month,
   and the desktop bridge present); the caller decides that. The item opens
   the same confirmation as before, and only confirming calls onDelete.
   ============================================================ */
import { useRef, useState } from 'react';
import { AnchoredMenu, ConfirmDialog, Icons } from './ui/index.js';

export function MonthMoreMenu({ label, canDelete, onDelete }) {
  const btn = useRef(null);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (!canDelete) return null;
  const short = `${label.mo.slice(0, 3)} ${label.yr}`;
  return (
    <>
      <button ref={btn} type="button" className={open ? "icon-btn month-more-btn is-open" : "icon-btn month-more-btn"}
        aria-label="More month actions" title="More month actions" aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}>
        <Icons.more size={18} />
      </button>
      {open && (
        <AnchoredMenu anchorRef={btn} label="Month actions" menu onClose={() => setOpen(false)}>
          {(close) => (
            <button type="button" role="menuitem" className="move-menu-item is-danger" autoFocus
              onClick={() => { close(); setConfirming(true); }}>
              <Icons.trash size={15} />
              <span className="truncate">{`Delete ${short}…`}</span>
            </button>
          )}
        </AnchoredMenu>
      )}
      {confirming && (
        <ConfirmDialog title={`Delete ${label.mo} ${label.yr}?`} width={440}
          confirmLabel="Delete month" icon={<Icons.trash size={15} />}
          onClose={() => setConfirming(false)}
          onConfirm={() => { setConfirming(false); onDelete(); }}>
          Only an empty month can go. If this one still has groups or income, delete those first. Other months are not affected.
        </ConfirmDialog>
      )}
    </>
  );
}
