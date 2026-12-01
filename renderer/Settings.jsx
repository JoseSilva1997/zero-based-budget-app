/* ============================================================
   Settings screen
   ============================================================ */
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Avatar, ConfirmDialog, Icons, Modal, PageHeader, Section, TextInline, Tile } from './ui/index.js';
import { BUDGET_THEMES, cx } from './lib/index.js';
import { api, can } from './lib/api.js';
import { useStore } from './store.jsx';
import { ACCT_ICON, ACCT_TYPE_LABEL } from './Accounts.jsx';
import { UpdateSettings } from './UpdateBanner.jsx';
import { BankConnectionSection } from './BankConnection.jsx';

/* ---- shortcuts ----------------------------------------------------------
   The menu accelerators are fetched from the main process rather than
   restated here, so this section cannot drift from what the menu binds.
   These in-app keys have no menu entry, so they are listed by hand; keep
   them in step with the components named beside each group.

   The two kinds are listed apart rather than merged: a menu accelerator
   answers wherever you are, an in-app key only answers inside the field,
   list or dialog it belongs to, and that is the difference a reader needs. */
const IN_APP_SHORTCUTS = [
  { group: "Editing the budget", label: "Commit and move down the same column", keys: ["Enter"] },
  { group: "Editing the budget", label: "Commit and move up the same column", keys: ["Shift", "Enter"] },
  { group: "Editing the budget", label: "Discard the edit and leave the field", keys: ["Esc"] },
  { group: "Editing the budget", label: "Step an entry's day up or down", keys: ["↑", "↓"], alt: true },
  { group: "Find", label: "Next match", keys: ["Enter"] },
  { group: "Find", label: "Previous match", keys: ["Shift", "Enter"] },
  { group: "Find", label: "Next / previous match", keys: ["↓", "↑"], alt: true },
  { group: "Find", label: "Close find", keys: ["Esc"] },
  { group: "Quick entry", label: "Move through the suggestions", keys: ["↓", "↑"], alt: true },
  { group: "Quick entry", label: "Pick the highlighted suggestion, or log the entry", keys: ["Enter"] },
  { group: "Quick entry", label: "Close the suggestion list", keys: ["Esc"] },
  { group: "Dialogs", label: "Close the Wallet, a dialog or a modal", keys: ["Esc"] },
];

/* `alt` rows are alternatives ("↓ or ↑"); everything else is a chord. */
function Keys({ keys, alt }) {
  return (
    <span className="keys">
      {keys.map((k, i) => (
        <React.Fragment key={k}>
          {i > 0 && <span className="keys-sep">{alt ? "/" : "+"}</span>}
          <kbd>{k}</kbd>
        </React.Fragment>
      ))}
    </span>
  );
}

/* Fixed group order, so the section reads the same however the menu list
   happens to arrive from the main process. Anything unlisted follows, by name. */
const GROUP_ORDER = ["Actions", "Navigation", "Editing the budget", "Quick entry", "Find", "Dialogs"];

function groupByTitle(rows) {
  const out = [];
  rows.forEach((r) => {
    const g = out.find((x) => x.title === r.group);
    if (g) g.rows.push(r); else out.push({ title: r.group, rows: [r] });
  });
  const rank = (t) => { const i = GROUP_ORDER.indexOf(t); return i === -1 ? GROUP_ORDER.length : i; };
  return out.sort((a, b) => rank(a.title) - rank(b.title) || a.title.localeCompare(b.title));
}

function ShortcutGroup({ title, rows, first }) {
  return (
    <div className={cx("sc-group", first && "is-first")}>
      <div className="eyebrow sc-group-title">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="sc-row">
          <span className="sc-label">{r.label}</span>
          <Keys keys={r.keys} alt={r.alt} />
        </div>
      ))}
    </div>
  );
}

function ShortcutsSection() {
  const [menuShortcuts, setMenuShortcuts] = useState([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (!can("shortcuts")) { setFailed(true); return; }
    // channel: "shortcuts:list" - input {}, returns ShortcutDoc[].
    api.shortcuts()
      .then((rows) => { if (live) setMenuShortcuts(rows); })
      .catch((err) => { console.error("shortcuts:list failed", err); if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const sections = [
    { kind: "menu", title: "From the application menu", note: "These answer anywhere in the app.", groups: groupByTitle(menuShortcuts) },
    { kind: "in-app", title: "Inside the app", note: "These answer only where they apply: the field you're editing, the list that's open, the dialog in front of you.", groups: groupByTitle(IN_APP_SHORTCUTS) },
  ].filter((s) => s.groups.length);

  return (
    <div className="panel">
      {failed && (
        <div className="set-row sc-failed">
          The menu shortcuts couldn't be read, so only the in-app keys are listed below.
        </div>
      )}
      {sections.map((s) => (
        <div key={s.kind}>
          {/* One level deeper than the other .set-row callers, inside this
              per-section wrapper: the stylesheet reaches it, so the first
              section's heading loses the rule and the second one keeps it as
              the divider between the two. */}
          <div className="set-row sc-head">
            <div className="sc-head-title">{s.title}</div>
            <div className="sc-head-note">{s.note}</div>
          </div>
          {s.groups.map((g, i) => <ShortcutGroup key={g.title} title={g.title} rows={g.rows} first={i === 0} />)}
        </div>
      ))}
    </div>
  );
}

function fileSize(n) {
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/* ---- restore ------------------------------------------------------------
   Restore is the only irreversible action in the app, so it is staged rather
   than fired from a file picker: choose from the app's own dated snapshots,
   see what the file actually contains next to what you have now, then confirm.
   A safety snapshot of the current data is taken by the main process first. */
function RestoreDialog({ onClose, onRestored }) {
  const [backups, setBackups] = useState(null); // null while loading
  const [pending, setPending] = useState(null); // validated { live, incoming }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => {
    let live = true;
    if (!can("listBackups")) { setBackups([]); return; }
    api.listBackups()
      .then((list) => { if (live) setBackups(list); })
      .catch((e) => { if (live) { setBackups([]); setErr(e.message); } });
    return () => { live = false; };
  }, []);

  const choose = async (filePath) => {
    setErr(null);
    try { setPending(await api.previewBackup(filePath)); }
    catch (e) { setErr(e.message); }
  };

  const onPickFile = (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    const filePath = can("pathForFile") ? api.pathForFile(f) : f.path;
    if (filePath) choose(filePath);
  };

  const confirm = async () => {
    setBusy(true); setErr(null);
    try { onRestored(await api.restoreBackup(pending.incoming.path)); }
    catch (e) { setErr(e.message); setBusy(false); setPending(null); }
  };

  // This device's own snapshots first: local always comes first, and the
  // cloud folder only adds what this device no longer has (or never made).
  const groups = [
    { key: "local", title: "On this device", items: (backups || []).filter((b) => b.source !== "cloud") },
    { key: "cloud", title: "Cloud folder", items: (backups || []).filter((b) => b.source === "cloud") },
  ].filter((g) => g.items.length);

  if (pending) {
    const { live, incoming } = pending;
    return (
      <ConfirmDialog title="Replace everything with this backup?" width={520}
        confirmLabel="Replace my data" icon={<Icons.upload size={15} />}
        busy={busy} onClose={() => setPending(null)} onConfirm={confirm}>
        <span className="confirm-summary">
          You have {plural(live.months, "month", "months")} and {plural(live.entries, "spending entry", "spending entries")} right now.
          This backup from {incoming.savedAt} holds {plural(incoming.months, "month", "months")} and {plural(incoming.entries, "spending entry", "spending entries")}.
        </span>
        <span className="confirm-note">
          Your current data is saved to a new backup first, so you can come back to it from this same list.
        </span>
      </ConfirmDialog>
    );
  }

  return (
    <Modal onClose={onClose} width={560} label="Restore from backup">
      <h3>Restore from backup</h3>
      <p>Pick a snapshot to go back to. Nothing changes until you confirm on the next screen.</p>

      {err && (
        <Alert className="restore-error">{err}</Alert>
      )}

      <div className="scroll-list backup-list">
        {backups === null && <div className="backup-loading">Looking for backups…</div>}
        {backups !== null && backups.length === 0 && (
          <div className="backup-empty">
            No backups yet. Use <strong>Back up now</strong> to make one, or choose a file below.
          </div>
        )}
        {groups.map((g, gi) => (
          <React.Fragment key={g.key}>
            {/* Headed only when there are two groups: with local backups
                alone the list reads exactly as it always has. */}
            {groups.length > 1 && (
              <div className={cx("eyebrow backup-group", gi && "is-ruled")}>{g.title}</div>
            )}
            {g.items.map((b, i) => (
              <button key={b.path} type="button" onClick={() => choose(b.path)}
                className={cx("backup-item", (i || groups.length > 1) && "is-ruled")}>
                {b.source === "cloud"
                  ? <Icons.cloud size={16} className="backup-item-icon" />
                  : <Icons.folder size={16} className="backup-item-icon" />}
                <span className="backup-item-text">
                  <span className="backup-item-date">{b.savedAt}</span>
                  <span className="backup-item-file truncate">
                    {b.source === "cloud" ? `${b.device} · ${b.fileName}` : b.fileName}
                  </span>
                </span>
                <span className="num backup-item-size">{fileSize(b.size)}</span>
              </button>
            ))}
          </React.Fragment>
        ))}
      </div>

      <div className="restore-foot">
        <>
          <input ref={fileRef} type="file" accept=".sqlite" onChange={onPickFile} className="restore-file-input" />
          <button className="btn btn-sm btn-ghost btn-quiet" onClick={() => fileRef.current.click()}>
            <Icons.folder size={14} /> Choose a file instead…
          </button>
        </>
        <button className="btn" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

/* ---- cloud backup folder ------------------------------------------------
   Every backup is saved in the data folder first; this only adds a copy in a
   folder the user's sync app (OneDrive, Dropbox, ...) uploads. The app never
   talks to a cloud service itself. The status is asked for again whenever
   lastBackup changes, because every backup also tries the copy. */
function CloudFolderSetting({ lastBackup, toast }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const available = can("cloudStatus");

  useEffect(() => {
    if (!available) return;
    let live = true;
    api.cloudStatus()
      .then((v) => { if (live) setSt(v); })
      .catch((err) => console.error("cloud:status failed", err));
    return () => { live = false; };
  }, [available, lastBackup]);

  if (!available) return null;

  const choose = async () => {
    setBusy(true);
    try {
      // channel: "cloud:choose" - opens the folder picker; null when cancelled.
      const next = await api.cloudChoose();
      if (next) {
        setSt(next);
        toast(next.lastError ? `Cloud folder set. ${next.lastError}` : "Cloud folder set. Your backups are copied there now.");
      }
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    try {
      setSt(await api.cloudDisconnect());
      toast("Stopped copying to the cloud folder. Backups already there were left alone.");
    } catch (err) {
      toast(err.message, "error");
    }
  };

  if (!st || !st.folder) {
    return (
      <Setting title="Cloud backup folder" sub="Also copy each backup to a folder your cloud app syncs, like OneDrive or Dropbox. Backups are always saved on this device first.">
        <button className="btn" onClick={choose} disabled={busy}><Icons.cloud size={15} /> Choose folder…</button>
      </Setting>
    );
  }

  const status = st.lastError
    || (st.lastCopyAt ? `Last copied ${st.lastCopyAt}.` : "Nothing copied yet.");
  return (
    <Setting title="Cloud backup folder"
      sub={<>Copying backups to <span className="cloud-path">{st.folder}</span>. {status}</>}>
      <button className="btn" onClick={choose} disabled={busy}><Icons.cloud size={15} /> Change…</button>
      <button className="btn btn-ghost btn-quiet" onClick={stop} disabled={busy}>Stop copying</button>
    </Setting>
  );
}

/* ---- categories ---------------------------------------------------------
   What each budget item is for, the same in every month. Listed under their
   groups with how much of the history they carry, because that is what
   archiving keeps and what merging moves.

   A merge is staged like a restore: pick where to, read what will move (the
   preview writes nothing), then confirm. The main process backs the database
   up before it merges, and that backup is the only undo.

   Each group folds under its heading (a disclosure button that, folded, says
   how many categories it holds), and "Collapse all" folds the lot, so a long
   list can be walked a group at a time. Folding is a view of this visit
   only: it starts open and is not saved, and it is kept by group id, so a
   group stays as it was across an archive or a merge that reloads the list. */
function CategoriesSection() {
  const { categories, previewMerge, dispatch, toast } = useStore();
  const [list, setList] = useState(null); // null while loading
  const [failed, setFailed] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [merging, setMerging] = useState(null); // the source category
  const [folded, setFolded] = useState(() => new Set()); // group ids folded away
  const idBase = React.useId();

  const load = async () => {
    try { setList(await categories()); setFailed(false); }
    catch (err) { console.error("category:list failed", err); setFailed(true); setList([]); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = list || [];
  // Two categories may share a name in different groups ("Going out" under
  // Bills and under Fun), so a name that is not unique is said with its group.
  const label = (c) =>
    rows.some((o) => o.id !== c.id && o.name.toLowerCase() === c.name.toLowerCase())
      ? `${c.name} (${c.groupName})` : c.name;

  const archivedCount = rows.filter((c) => c.archived).length;
  const groups = [];
  rows.filter((c) => showArchived || !c.archived).forEach((c) => {
    const g = groups.find((x) => x.id === c.groupId);
    if (g) g.cats.push(c); else groups.push({ id: c.groupId, name: c.groupName, cats: [c] });
  });

  const anyOpen = groups.some((g) => !folded.has(g.id));
  const toggleGroup = (id) => setFolded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const foldAll = () => setFolded(anyOpen ? new Set(groups.map((g) => g.id)) : new Set());

  const setArchived = async (c, archived) => {
    const res = await dispatch({ type: "setCategoryArchived", id: c.id, archived });
    if (res.ok) await load();
  };

  const onMerged = async (res, from, into) => {
    setMerging(null);
    await load();
    toast(`Merged ${from.name} into ${into.name}. Your data from before was saved as ${res.backup}`);
  };

  return (
    <div className="panel">
      <div className="set-row acct-note">
        What each budget item is for, the same in every month: renaming or moving an item on the
        month screen changes it everywhere. An archived category is hidden from the pickers and from
        months you create next, and its history stays where it is.
      </div>
      {failed && <div className="set-row sc-failed">Your categories couldn't be read.</div>}
      {list && !failed && rows.length === 0 && (
        <div className="set-row sc-failed">No categories yet. They appear as you add items to a month.</div>
      )}
      {groups.length > 0 && (
        <div className="cat-tools">
          <button type="button" className="btn btn-sm btn-ghost btn-quiet" onClick={foldAll}>
            {anyOpen ? "Collapse all" : "Expand all"}
          </button>
        </div>
      )}
      {groups.map((g) => {
        const open = !folded.has(g.id);
        const regionId = `${idBase}-group-${g.id}`;
        return (
          <div key={g.id} className={cx("cat-group", !open && "is-folded")}>
            <h2 className="cat-group-head">
              <button type="button" className={cx("cat-group-title eyebrow", open && "is-open")}
                aria-expanded={open} aria-controls={regionId} onClick={() => toggleGroup(g.id)}>
                <Icons.right size={13} className="cat-group-caret" />
                <span className="truncate">{g.name}</span>
                {!open && (
                  <span className="cat-group-count">
                    {g.cats.length}<span className="sr-only"> {g.cats.length === 1 ? "category" : "categories"}</span>
                  </span>
                )}
              </button>
            </h2>
            <div id={regionId} className="cat-group-rows" hidden={!open}>
              {g.cats.map((c) => (
                <div key={c.id} className={cx("cat-row", c.archived && "is-archived")}>
                  <div className="cat-text">
                    <div className="cat-name truncate">{c.name}</div>
                    <div className="cat-usage">
                      {c.archived && "Archived · "}
                      {plural(c.lines, "month", "months")} · {plural(c.entries, "entry", "entries")}
                    </div>
                  </div>
                  <div className="row-actions cat-actions">
                    {rows.length > 1 && (
                      <button className="btn btn-sm btn-ghost" aria-label={`Merge ${label(c)} into another category`}
                        onClick={() => setMerging(c)}>
                        <Icons.merge size={14} /> Merge…
                      </button>
                    )}
                    <button className="btn btn-sm btn-ghost" aria-label={`${c.archived ? "Unarchive" : "Archive"} ${label(c)}`}
                      onClick={() => setArchived(c, !c.archived)}>
                      {c.archived ? "Unarchive" : "Archive"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
      {archivedCount > 0 && (
        <div className="set-row set-row-add">
          <button className="btn btn-sm btn-ghost btn-quiet" aria-expanded={showArchived}
            onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? "Hide archived" : `Show archived (${archivedCount})`}
          </button>
        </div>
      )}

      {merging && (
        <MergeDialog from={merging} rows={rows} label={label} previewMerge={previewMerge}
          dispatch={dispatch} onClose={() => setMerging(null)} onMerged={onMerged} />
      )}
    </div>
  );
}

/* "Moves 143 entries across 9 months into Groceries. Going out is deleted." */
function mergeImpactText({ entries, months }, from, into) {
  const moved = entries
    ? `Moves ${plural(entries, "entry", "entries")} across ${plural(months, "month", "months")} into ${into.name}.`
    : months
      ? `Moves its plan in ${plural(months, "month", "months")} into ${into.name}; nothing is logged against it.`
      : "Nothing is planned or logged under it.";
  return `${moved} ${from.name} is deleted.`;
}

function MergeDialog({ from, rows, label, previewMerge, dispatch, onClose, onMerged }) {
  const [intoId, setIntoId] = useState("");
  const [impact, setImpact] = useState(null); // the preview, once asked for
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const into = rows.find((c) => String(c.id) === intoId);

  // Every other category, under its group: the target can be in any group.
  const targets = [];
  rows.filter((c) => c.id !== from.id).forEach((c) => {
    const g = targets.find((x) => x.id === c.groupId);
    if (g) g.cats.push(c); else targets.push({ id: c.groupId, name: c.groupName, cats: [c] });
  });

  const review = async () => {
    setErr(null);
    try { setImpact(await previewMerge(from.id, into.id)); }
    catch (e) { setErr(e.message); }
  };

  const confirm = async () => {
    setBusy(true);
    const res = await dispatch({ type: "mergeCategories", fromId: from.id, intoId: into.id });
    if (res.ok) onMerged(res.value, from, into);
    else { setBusy(false); setImpact(null); }
  };

  if (impact && into) {
    return (
      <ConfirmDialog title={`Merge ${label(from)} into ${label(into)}?`} width={520}
        confirmLabel="Merge categories" icon={<Icons.merge size={15} />}
        busy={busy} onClose={() => setImpact(null)} onConfirm={confirm}>
        <span className="confirm-summary">{mergeImpactText(impact, from, into)}</span>
        <span className="confirm-note">
          In a month that has both, the two lines become one and their planned amounts are added.
          Your data is backed up first, and restoring that backup is the only undo.
        </span>
      </ConfirmDialog>
    );
  }

  return (
    <Modal onClose={onClose} width={520}>
      <h3>Merge {label(from)}</h3>
      <p>
        Everything planned and logged under {from.name}, in every month, moves into the category you
        pick. It can be in any group. You'll see what moves before anything changes.
      </p>
      {err && <Alert className="restore-error">{err}</Alert>}
      <select value={intoId} aria-label="Merge into" onChange={(e) => setIntoId(e.target.value)}
        className="btn merge-select">
        <option value="" disabled>Choose a category…</option>
        {targets.map((g) => (
          <optgroup key={g.id} label={g.name}>
            {g.cats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{c.archived ? " (archived)" : ""}</option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="merge-foot">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={review} disabled={!into}>Review merge</button>
      </div>
    </Modal>
  );
}

function Setting({ title, sub, children }) {
  return (
    <div className="set-row set-item">
      <div>
        <div className="set-title">{title}</div>
        {sub && <div className="set-sub">{sub}</div>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

/* ---- the hub ------------------------------------------------------------
   Settings opens on a list of categories rather than one long page of every
   setting: each row names a category and says in a line what is inside, and
   opening one shows that category alone under a "Back to Settings" arrow.
   The order is the order the long page had, with Updates and the version
   folded into General and the two household lists into Household.

   Bank connection is only listed when the bridge offers it, which is the same
   condition under which its section draws anything at all. */
const SETTINGS_CATEGORIES = [
  { id: "general", name: "General", icon: Icons.settings, sub: "Currency symbol, updates and the app version" },
  { id: "appearance", name: "Appearance", icon: Icons.moon, sub: "The app's theme" },
  { id: "household", name: "Household", icon: Icons.user, sub: "Who lives here, and the accounts that fund the budget" },
  { id: "categories", name: "Categories", icon: Icons.grid, sub: "Archive or merge what each budget item is for" },
  { id: "data", name: "Data & backup", icon: Icons.folder, sub: "Backups, the cloud folder, restoring and the data folder" },
  { id: "bank", name: "Bank connection", icon: Icons.wallet, sub: "Fetch transactions from your bank through BankSync", when: () => can("bankSyncStatus") },
  { id: "shortcuts", name: "Shortcuts", icon: Icons.keyboard, sub: "Keys from the menu, and keys inside the app" },
];

function SettingsHub({ categories, onOpen, rowRefs }) {
  return (
    <div className="panel is-clipped settings-hub">
      {categories.map((c) => (
        <button key={c.id} type="button" className="settings-cat" data-settings-category={c.name}
          ref={(el) => { rowRefs.current[c.id] = el; }} onClick={(e) => onOpen(c.id, e)}>
          <Tile size="sm" icon={c.icon} />
          <span className="settings-cat-text">
            <span className="settings-cat-name">{c.name}</span>
            <span className="settings-cat-sub">{c.sub}</span>
          </span>
          <Icons.right size={16} className="settings-cat-chev" />
        </button>
      ))}
    </div>
  );
}

function SettingsScreen({ state, dispatch, currency, toast }) {
  const s = state.settings;
  const { backupNow } = useStore();
  const [restoring, setRestoring] = useState(false);
  const [removeMember, setRemoveMember] = useState(null);
  const [removeAccount, setRemoveAccount] = useState(null);
  // Which category is open; null is the hub. Opening Settings from the
  // sidebar or the menu remounts this screen (see main.jsx), so it always
  // starts on the hub.
  const [open, setOpen] = useState(null);
  const lastOpened = useRef(null);
  const backRef = useRef(null);
  const rowRefs = useRef({});
  // Asked for rather than typed, so this and Help > Version cannot drift.
  const [version, setVersion] = useState(null);
  useEffect(() => {
    // channel: "app:version" - input {}, returns the string from app.getVersion().
    if (!can("appVersion")) return;
    let live = true;
    api.appVersion()
      .then((v) => { if (live) setVersion(v); })
      .catch((err) => console.error("app:version failed", err));
    return () => { live = false; };
  }, []);

  // Focus follows the page: onto the back arrow when a category opens, and
  // back onto that category's row when it closes, so a keyboard user is never
  // dropped at the top of the document. The button that was pressed has just
  // unmounted, so Chromium would treat this focus as keyboard focus and ring
  // it; after a mouse click (a click count above 0, which Enter and Space
  // leave at 0) the ring is turned off, and only keyboard users see it.
  const byPointer = useRef(false);
  useEffect(() => {
    const opts = { focusVisible: !byPointer.current };
    if (open) backRef.current?.focus(opts);
    else if (lastOpened.current) rowRefs.current[lastOpened.current]?.focus(opts);
  }, [open]);

  const openCategory = (id, e) => { byPointer.current = e.detail > 0; lastOpened.current = id; setOpen(id); };
  const closeCategory = (e) => { byPointer.current = e.detail > 0; setOpen(null); };

  const onRestored = (res) => {
    setRestoring(false);
    dispatch({ type: "restore" }); // re-hydrate the whole store from the restored DB
    toast(`Restored. Your previous data was saved as ${res.safetyCopy}`);
  };

  const CURRENCIES = ["$", "£", "€"];
  const AUTO = [["off", "Off"], ["onclose", "On app close"]];
  const MEMBER_COLORS = ["#2fbf87", "#f0894e", "#5b8def", "#a87bf0", "#e0b84a", "#fb5e7e"];
  // A swatch that differs only by its fill is six identical buttons to anyone
  // who cannot see it, so each one is named by the colour it actually sets.
  const COLOR_NAME = { "#2fbf87": "Green", "#f0894e": "Orange", "#5b8def": "Blue", "#a87bf0": "Purple", "#e0b84a": "Gold", "#fb5e7e": "Pink" };

  const categories = SETTINGS_CATEGORIES.filter((c) => !c.when || c.when());
  const cat = categories.find((c) => c.id === open);

  /* Each category's settings, exactly as they stood on the long page. */
  const page = () => {
    switch (open) {
      case "general": return (
        <>
          <div className="panel is-feature">
            <Setting title="Currency symbol" sub="Shown before every amount across the app.">
              {/* A radiogroup in a segmented tray. */}
              <div role="radiogroup" aria-label="Currency symbol" className="chip-tray">
                {CURRENCIES.map(c => {
                  const on = s.currency === c;
                  return (
                    <button key={c} role="radio" aria-checked={on} aria-label={`Use ${c} as the currency symbol`}
                      onClick={() => dispatch({ type: "updateSettings", patch: { currency: c } })}
                      className={cx("num", "chip-radio", "currency-chip", on && "is-on")}>
                      {c}
                      {on && (
                        <span className="chip-tick">
                          <Icons.check size={10} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </Setting>
          </div>

          <Section title="Updates" />
          <div className="panel"><UpdateSettings /></div>
          <div className="settings-foot">
            <Icons.coins size={14} /> House Budget · local-first{version ? ` · v${version}` : ""}
          </div>
        </>
      );
      case "appearance": return (
        <div className="panel is-feature theme-panel">
          <div className="theme-heading">Theme</div>
          {/* Driven entirely by BUDGET_THEMES: a theme added to that registry
              appears here with no change to this file.

              Each card is painted with the theme it previews rather than the one
              the app is wearing, which is why th.bg is inline and why
              .theme-card's borders are fixed rgba() values. Selection is the
              accent ring plus the ACTIVE caption in the corner. */}
          <div role="radiogroup" aria-label="Theme" className="theme-grid">
            {BUDGET_THEMES.map((th) => {
              const on = s.theme === th.id;
              return (
                <button key={th.id} role="radio" aria-checked={on} aria-label={`${th.label} theme`}
                  onClick={() => dispatch({ type: "updateSettings", patch: { theme: th.id } })}
                  className={cx("theme-card", on && "is-on")}
                  style={{ background: th.bg }}>
                  <span className="theme-card-name">{th.label}</span>
                  {on && (
                    <span className="theme-card-active">Active</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      );
      case "household": return (
        <>
          <Section title="Household members" />
          <div className="panel">
            {s.members.map(m => (
              <div key={m.id} className="set-row member-row">
                <Avatar member={m} size={32} />
                <TextInline value={m.name} col="memberName" label="Member name" onCommit={(v) => dispatch({ type: "updateMember", id: m.id, patch: { name: v } })} className="set-inline-name" />
                {/* Hover-revealed: six colour dots per member on every resting row
                    would be the noisiest thing on the screen, and picking a colour
                    is a once-a-year act. Keyboard focus reveals them the same
                    way. */}
                <div className="row-actions member-actions">
                  <div role="radiogroup" aria-label={`Colour for ${m.name}`} className="swatch-row">
                    {MEMBER_COLORS.map(c => {
                      const on = m.color === c;
                      return (
                        <button key={c} role="radio" aria-checked={on} aria-label={COLOR_NAME[c] || c}
                          title={COLOR_NAME[c] || c}
                          onClick={() => dispatch({ type: "updateMember", id: m.id, patch: { color: c } })}
                          className={cx("swatch", on && "is-on")}
                          style={{ background: c }}>
                          {/* the swatches are fixed hex, not theme tokens, so the
                              dark tick .swatch sets reads on every one of them */}
                          {on && <Icons.check size={11} />}
                        </button>
                      );
                    })}
                  </div>
                  <button className="icon-btn member-remove" title={`Remove ${m.name}`} aria-label={`Remove ${m.name}`} disabled={s.members.length <= 1} onClick={() => setRemoveMember(m)}><Icons.trash size={16} /></button>
                </div>
              </div>
            ))}
            <div className="set-row set-row-add">
              <button className="btn btn-sm btn-ghost btn-quiet" onClick={() => dispatch({ type: "addMember", name: "New member", color: MEMBER_COLORS[s.members.length % MEMBER_COLORS.length] })}><Icons.plus size={14} /> Add member</button>
            </div>
          </div>

          <Section title="Funding accounts" />
          <div className="panel">
            <div className="set-row acct-note">
              Where money actually sits: a current account, a joint one, a savings pot.
              Each budget item is funded from one of these, and the Wallet then shows who moves what.
            </div>
            {(s.accounts || []).map(a => {
              const owner = s.members.find(m => m.id === a.owner);
              return (
                <div key={a.id} className="set-row account-row">
                  <Tile size="sm" icon={Icons[ACCT_ICON[a.type] || "coins"]} tint={a.color} />
                  <TextInline value={a.name} col="accountName" label="Account name" onCommit={(v) => dispatch({ type: "updateAccount", id: a.id, patch: { name: v } })} className="set-inline-name" />
                  <select value={a.type} aria-label={`Account type for ${a.name}`} onChange={(e) => dispatch({ type: "updateAccount", id: a.id, patch: { type: e.target.value } })} className="btn btn-sm account-select">
                    {Object.entries(ACCT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <select value={a.owner || ""} aria-label={`Who owns ${a.name}`} onChange={(e) => dispatch({ type: "updateAccount", id: a.id, patch: { owner: e.target.value || null } })} className="btn btn-sm account-select">
                    <option value="">Shared</option>
                    {s.members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                  <div className="row-actions">
                    <button className="icon-btn" title={`Remove ${a.name}`} aria-label={`Remove account ${a.name}`} onClick={() => setRemoveAccount(a)}><Icons.trash size={16} /></button>
                  </div>
                </div>
              );
            })}
            <div className="set-row set-row-add">
              <button className="btn btn-sm btn-ghost btn-quiet" onClick={() => dispatch({ type: "addAccount", name: "New account", color: MEMBER_COLORS[(s.accounts || []).length % MEMBER_COLORS.length], accType: "main" })}><Icons.plus size={14} /> Add account</button>
            </div>
          </div>
        </>
      );
      case "categories": return <CategoriesSection />;
      case "data": return (
        <div className="panel">
          <Setting title="Manual backup" sub={`Save a snapshot of all your budget data to a file. Last backup: ${s.lastBackup || "never"}.`}>
            <button className="btn btn-primary" onClick={backupNow}><Icons.download size={15} /> Back up now</button>
          </Setting>
          <Setting title="Automatic backups" sub="When the app should quietly save a snapshot for you.">
            <div role="radiogroup" aria-label="Automatic backups" className="chip-tray">
              {AUTO.map(([val, label]) => {
                const on = s.autoBackup === val;
                return (
                  <button key={val} role="radio" aria-checked={on} onClick={() => dispatch({ type: "updateSettings", patch: { autoBackup: val } })}
                    className={cx("seg-item", on && "is-on")}>
                    {/* the tick keeps its space when hidden, so choosing an option
                        does not shuffle the other one sideways - see .seg-check */}
                    <Icons.check size={12} className="seg-check" />
                    {label}
                  </button>
                );
              })}
            </div>
          </Setting>
          <CloudFolderSetting lastBackup={s.lastBackup} toast={toast} />
          <Setting title="Restore from backup" sub="Go back to a saved snapshot. You'll see what it contains and confirm before anything is replaced, and your current data is backed up first.">
            <button className="btn" onClick={() => setRestoring(true)}><Icons.upload size={15} /> Restore…</button>
          </Setting>
          <Setting title="Data folder" sub="Your budget file and its backups live in the app's private data folder on this device. Only a cloud backup folder, if you set one, gets copies.">
            <button className="btn" onClick={async () => {
              // channel: "data:revealFolder" - input {}, returns { path }.
              if (!can("revealDataFolder")) { toast("Opening the data folder needs the desktop app", "error"); return; }
              try { await api.revealDataFolder(); toast("Opening data folder…"); }
              catch (err) { console.error("data:revealFolder failed", err); toast(`Couldn't open the data folder. ${err.message}`, "error"); }
            }}><Icons.folder size={15} /> Open data folder</button>
          </Setting>
        </div>
      );
      /* BankConnectionSection draws its own "Bank connection" heading, which
         this page's title already says; .settings-bank hides that one. */
      case "bank": return (
        <div className="settings-bank">
          <BankConnectionSection accounts={s.accounts || []} toast={toast} />
        </div>
      );
      case "shortcuts": return <ShortcutsSection />;
      default: return null;
    }
  };

  return (
    /* Full width, like every other screen's .fade-in, so these panels reach the
       same right edge as the rest of the app. Individual rows cap their own
       prose (the `sub` line tops out at 460px) so a wide window doesn't stretch
       sentences thin. */
    <div className="fade-in">
      {cat ? (
        <>
          {/* The arrow sits beside the title rather than above it, so the
              title stays where the hub's "Settings" title was. */}
          <div className="settings-page-head">
            <button ref={backRef} type="button" className="icon-btn settings-back"
              aria-label="Back to Settings" title="Back to Settings" onClick={closeCategory}>
              <Icons.left size={20} />
            </button>
            <PageHeader title={cat.name} sub={cat.sub} />
          </div>
          {page()}
        </>
      ) : (
        <>
          <PageHeader title="Settings" sub="Preferences for this household. Everything stays on this device." />
          <SettingsHub categories={categories} onOpen={openCategory} rowRefs={rowRefs} />
        </>
      )}

      {restoring && <RestoreDialog onClose={() => setRestoring(false)} onRestored={onRestored} />}

      {removeMember && (
        <ConfirmDialog title={`Remove ${removeMember.name}?`}
          confirmLabel="Remove member" icon={<Icons.trash size={15} />}
          onClose={() => setRemoveMember(null)}
          onConfirm={() => { dispatch({ type: "removeMember", id: removeMember.id }); setRemoveMember(null); }}>
          Any account owned by {removeMember.name} becomes shared. If they have income recorded in any month, the app will keep them so that history stays intact.
        </ConfirmDialog>
      )}

      {removeAccount && (
        <ConfirmDialog title={`Remove "${removeAccount.name}"?`}
          confirmLabel="Remove account" icon={<Icons.trash size={15} />}
          onClose={() => setRemoveAccount(null)}
          onConfirm={() => { dispatch({ type: "removeAccount", id: removeAccount.id }); setRemoveAccount(null); }}>
          Every budget item funded by this account, in every month, becomes unassigned. Your amounts and spending are kept, but the Wallet will no longer know who moves that money.
        </ConfirmDialog>
      )}
    </div>
  );
}

export { SettingsScreen, CategoriesSection };
