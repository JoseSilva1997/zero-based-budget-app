/* ============================================================
   Upload transactions - the sheet that turns bank statements into entries.

   Two steps in one sheet. Upload: one drop zone for every statement, which
   holds the CSVs dropped on it until Review, and then asks in one dialog
   which account each is for (started on the backend's guess) before sending
   them. Review (Review.jsx): the household's categories one at a time, each
   with the transactions that go in it. Confirm writes those as entries in the
   month you are on.

   The review is the server's, recomputed on every read (classifier, labels,
   duplicates), so after any change the sheet reads it again rather than
   patching its own copy.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AnchoredMenu, ConfirmDialog, DatePick, Icons, Modal, Sheet } from './ui/index.js';
import { confirmReceipt, cx, fetchWindow, fmt, monthLabel, shortDate } from './lib/index.js';
import { MONTH_NAMES } from './lib/dates.js';
import { ReviewStep, useDecisions } from './Review.jsx';
import { useStore } from './store.jsx';

/* The statement formats House Budget reads, by preset key, as a household
   would name the bank. */
const PRESETS = [["monzo", "Monzo"], ["lloyds", "Lloyds"], ["revolut", "Revolut"], ["natwest", "NatWest"]];
const presetName = (key) => (PRESETS.find(([k]) => k === key) || [key, key])[1];

/* ---- setting an account's bank up, on its file's line -----------------
   The first statement sent for an account with no bank (or a Revolut file
   with several products in it) comes back as needs_bank. Rather than another
   dialog, the file's own line in the "which account" dialog asks: an
   existing bank, or a new one named here, with the format already chosen
   from the file's own header; and for Revolut, which of the file's products
   this account is. Choosing sends the file again. */
function BankSetup({ account, bank, need, onDone, onCancel }) {
  const { imports } = useStore();
  const [banks, setBanks] = useState(null);
  const [bankId, setBankId] = useState("new");
  const [preset, setPreset] = useState(need.preset || "monzo");
  const [name, setName] = useState(presetName(need.preset || "monzo"));
  const [product, setProduct] = useState(need.products && need.products.length ? need.products[0] : "");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // An account that already has its bank (a Revolut one still missing its
  // product) keeps it; otherwise a bank already using the file's format is
  // the likeliest answer.
  useEffect(() => {
    let live = true;
    imports.banks().then((list) => {
      if (!live) return;
      setBanks(list);
      const match = bank || list.find((b) => b.preset === need.preset);
      if (match) setBankId(String(match.id));
    }).catch((err) => { if (live) { setBanks([]); setError(err.message); } });
    return () => { live = false; };
  }, [imports, bank, need.preset]);

  const chosen = bankId === "new" ? null : (banks || []).find((b) => String(b.id) === bankId) || null;
  const effectivePreset = chosen ? chosen.preset : preset;
  const askProduct = effectivePreset === "revolut" && need.products && need.products.length > 0;
  const ready = !busy && banks !== null && (chosen || name.trim()) && (!askProduct || product);

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await imports.setUpBank({
        accountId: account.id,
        bankId: chosen ? chosen.id : null,
        newBank: chosen ? null : { name: name.trim(), preset },
        product: askProduct ? product : null,
      });
      await onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const typePreset = (v) => {
    // Keep a name the household typed; follow the format only while the name
    // is still the one this form suggested.
    if (name === presetName(preset)) setName(presetName(v));
    setPreset(v);
  };

  return (
    <form className="upload-setup" onSubmit={submit}>
      <div className="upload-setup-lead">{need.preset
        ? `This looks like a ${presetName(need.preset)} statement. Which bank is ${account.name} with?`
        : `House Budget couldn't tell which bank this statement is from. Which bank is ${account.name} with?`}</div>
      <div className="upload-setup-fields">
        <label className="upload-setup-field">
          <span className="eyebrow upload-setup-label">Bank</span>
          <select className="sel tinput tray" value={bankId} aria-label={`Bank for ${account.name}`}
            onChange={(e) => setBankId(e.target.value)}>
            {(banks || []).map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
            <option value="new">A new bank…</option>
          </select>
        </label>
        {!chosen && (
          <>
            <label className="upload-setup-field">
              <span className="eyebrow upload-setup-label">Its name</span>
              <input className="tinput tray" value={name} aria-label="Name of the new bank" placeholder="Bank name"
                onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="upload-setup-field">
              <span className="eyebrow upload-setup-label">Statement format</span>
              <select className="sel tinput tray" value={preset} aria-label={`Statement format for ${account.name}`}
                onChange={(e) => typePreset(e.target.value)}>
                {PRESETS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </label>
          </>
        )}
        {askProduct && (
          <label className="upload-setup-field">
            <span className="eyebrow upload-setup-label">Revolut account</span>
            <select className="sel tinput tray" value={product} aria-label={`Revolut account for ${account.name}`}
              onChange={(e) => setProduct(e.target.value)}>
              {need.products.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        )}
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="upload-setup-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={!ready}>{busy ? "Working…" : "Use this bank"}</button>
      </div>
    </form>
  );
}

/* ---- which account each statement is for, asked once at Review ---------
   Every held file on one line: its name and an account to send it to,
   started on the backend's guess where the file made it clear (its format,
   and the account number it names) and empty otherwise. Add and review
   waits until every line has an account, then sends the files one at a
   time, in order: an outcome belongs to the file that earned it, so it is
   said on that file's line, in the backend's own words, and the files after
   it still go. A file whose account has no bank yet (or a Revolut one whose
   product isn't chosen) opens the bank setup on its line, and is sent again
   once that is done, so setting a bank up never means choosing the file
   twice. A file that went in leaves the dialog; with none left, it hands on
   to the review. */
function AssignDialog({ held, review, month, onSent, onChanged, onCancel, onDone }) {
  const { imports } = useStore();
  const accounts = review.accounts;
  // { key, file, accountId: string, error, need: { id, preset, products, message } }
  const [lines, setLines] = useState(held);
  // What is left, for a retry that finishes after other lines have changed.
  const linesNow = useRef(lines);
  linesNow.current = lines;
  const [busy, setBusy] = useState(false);
  const needs = useRef(0);
  const patch = (key, p) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  // Sends one line's file; true when it went in.
  const sendLine = async (line) => {
    try {
      const res = await imports.upload(month, Number(line.accountId), line.file);
      if (res && res.status === "needs_bank") {
        needs.current += 1;
        patch(line.key, { error: null, need: { id: needs.current, preset: res.preset, products: res.products, message: res.message } });
        return false;
      }
      onSent(line.key);
      return true;
    } catch (err) {
      patch(line.key, { error: err.message, need: null });
      return false;
    }
  };

  const finish = async (left) => {
    await onChanged();
    if (left === 0) onDone();
  };

  const sendAll = async () => {
    setBusy(true);
    let left = 0;
    for (const line of lines) {
      if (await sendLine(line)) setLines((ls) => ls.filter((l) => l.key !== line.key));
      else left += 1;
    }
    setBusy(false);
    await finish(left);
  };

  const retry = async (line) => {
    const went = await sendLine({ ...line, need: null });
    const left = linesNow.current.filter((l) => !(went && l.key === line.key)).length;
    if (went) setLines((ls) => ls.filter((l) => l.key !== line.key));
    await finish(left);
  };

  const ready = !busy && lines.length > 0 && lines.every((l) => l.accountId !== "");

  return (
    <Modal onClose={busy ? noop : onCancel} width={640}>
      <h3>Which account is each statement for?</h3>
      <p>Where a file says which account it is, that account is already chosen. Choose the rest.</p>
      <ul className="upload-assign" data-assign>
        {lines.map((line) => {
          const entry = accounts.find((e) => String(e.account.id) === line.accountId) || null;
          return (
            <li key={line.key} className="upload-assign-line" data-assign-file={line.file.name}>
              <div className="upload-assign-head">
                <Icons.copy size={14} className="upload-file-glyph" />
                <span className="upload-file-name truncate" title={line.file.name}>{line.file.name}</span>
                <select className="sel tinput tray upload-assign-account" value={line.accountId} disabled={busy}
                  aria-label={`Account for ${line.file.name}`}
                  onChange={(e) => patch(line.key, { accountId: e.target.value, error: null, need: null })}>
                  <option value="" disabled>Choose an account…</option>
                  {accounts.map((e) => <option key={e.account.id} value={String(e.account.id)}>{e.account.name}</option>)}
                </select>
              </div>
              {line.need && entry ? (
                <BankSetup key={line.need.id} account={entry.account} bank={entry.bank} need={line.need}
                  onCancel={() => patch(line.key, { need: null, error: line.need.message })}
                  onDone={async () => { await onChanged(); await retry(line); }} />
              ) : line.error && <Alert className="upload-assign-error">{line.error}</Alert>}
            </li>
          );
        })}
      </ul>
      <div className="upload-assign-foot">
        <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" onClick={sendAll} disabled={!ready}>
          {busy ? "Adding…" : "Add and review"}
        </button>
      </div>
    </Modal>
  );
}

/* ---- fetch from the bank ------------------------------------------------
   The box's lower section, under the statements, for the bank accounts
   linked in Settings. With no bank connected, or none of its accounts
   linked, it is still drawn, greyed, with a line saying what to do in
   Settings, and Fetch is off: it is there to say the way in exists.

   The dates read "28 Nov" (DatePick), as Month Budget's own do. The start is
   the first day the month counts ('period'), and can reach back to the 1st
   of the month before; the end is the last day the month counts, or today if
   that is sooner. No day after today can be picked (nor after the month's
   last day, which the fetch itself refuses), and the start can't pass the
   end. 'today' is the day the sheet takes as today, for tests; the computer's
   own day otherwise. A date outside the range marks its button and says the
   range, and Fetch waits. A tickbox per linked bank account, all ticked each
   time the sheet opens, says which are fetched. Each ticked one is added to
   the upload as a file; a refusal (already fetched, nothing in the period)
   is said with its account's label and the rest go on. */
function BankFetch({ targets, connected, month, period, today, onChanged, onError }) {
  const none = targets.length === 0;
  const { imports } = useStore();
  const win = fetchWindow(month, today || new Date(), period);
  const [from, setFrom] = useState(win.from);
  const [to, setTo] = useState(win.to);
  const [unticked, setUnticked] = useState(() => new Set());
  const [fetching, setFetching] = useState(false);
  const chosen = targets.filter((a) => !unticked.has(a.key));
  const [listOpen, setListOpen] = useState(false);
  const listBtn = useRef(null);
  const closeList = useCallback(() => setListOpen(false), []);
  const summary = none ? "No accounts"
    : chosen.length === targets.length ? "All accounts"
      : chosen.length === 0 ? "Choose accounts"
        : chosen.length === 1 ? chosen[0].label : `${chosen.length} of ${targets.length} accounts`;
  // The menu is portalled out of the sheet, so Tab off either end closes it
  // and carries on from the dropdown button.
  const leaveList = (e, close) => {
    if (e.key !== "Tab") return;
    const ticks = [...e.currentTarget.querySelectorAll("input")];
    if (e.target === ticks[e.shiftKey ? 0 : ticks.length - 1]) close();
  };
  const fromOk = !!from && from >= win.min && from <= win.max;
  // The end is judged against the start only once the start itself is good.
  const toMin = fromOk ? from : win.min;
  const toOk = !!to && to >= toMin && to <= win.max;
  const datesOk = fromOk && toOk;
  // The calendar keeps the start to the end, once the end is good.
  const fromMax = toOk ? to : win.max;

  const toggle = (key) => setUnticked((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const run = async () => {
    setFetching(true);
    onError(null);
    const problems = [];
    // Pots of one bank are separate bank accounts that fetch into the same
    // account, so each account is fetched once, with all its chosen pots.
    const byAccount = new Map();
    for (const a of chosen) {
      if (!byAccount.has(a.linkedAccountId)) byAccount.set(a.linkedAccountId, []);
      byAccount.get(a.linkedAccountId).push(a);
    }
    for (const [accountId, list] of byAccount) {
      try { await imports.fetchFromBank(month, accountId, from, to, list.map((a) => a.key)); }
      catch (err) { problems.push(`${list.map((a) => a.label).join(", ")}: ${err.message}`); }
    }
    if (problems.length) onError(problems.join(" "));
    await onChanged();
    setFetching(false);
  };

  return (
    <div className="upload-bank" data-bank-fetch>
      <div className="upload-bank-row">
        <button ref={listBtn} type="button" className="btn btn-sm upload-bank-pick" data-bank-pick disabled={none}
          aria-label={`Bank accounts to fetch: ${summary}`} aria-expanded={listOpen}
          onClick={() => setListOpen((o) => !o)}>
          <span className="truncate">{summary}</span> <Icons.down size={14} />
        </button>
        {listOpen && (
          <AnchoredMenu anchorRef={listBtn} className="upload-bank-menu" label="Bank accounts to fetch" onClose={closeList}>
            {(close) => (
              <div onKeyDown={(e) => leaveList(e, close)}>
                {targets.map((a, i) => (
                  <label key={a.key} className="upload-bank-account">
                    <input type="checkbox" className="upload-tick" autoFocus={i === 0} checked={!unticked.has(a.key)}
                      aria-label={`Fetch ${a.label}`} onChange={() => toggle(a.key)} />
                    <span className="truncate" title={a.label}>{a.label}</span>
                  </label>
                ))}
              </div>
            )}
          </AnchoredMenu>
        )}
        <div className="upload-bank-when">
          <span className="upload-bank-word">From</span>
          <DatePick label="Fetch from" value={from} min={win.min} max={fromMax} onPick={setFrom} disabled={none}
            invalid={!fromOk} describedBy={fromOk ? undefined : "upload-bank-range"} />
          <span className="upload-bank-word">to</span>
          <DatePick label="Fetch to" value={to} min={toMin} max={win.max} onPick={setTo} disabled={none}
            invalid={!toOk} describedBy={fromOk && !toOk ? "upload-bank-range" : undefined} />
        </div>
        <button className="btn upload-bank-go" onClick={run} disabled={fetching || chosen.length === 0 || !datesOk}
          aria-describedby={none ? "upload-bank-none" : undefined}>
          <Icons.download size={16} /> {fetching ? "Fetching…" : "Fetch from bank"}
        </button>
      </div>
      {!datesOk && (
        <span id="upload-bank-range" className="upload-bank-range" data-bank-range>
          {fromOk ? `Choose an end from ${shortDate(toMin)} to ${shortDate(win.max)}.` : `Choose a start from ${shortDate(win.min)} to ${shortDate(win.max)}.`}
        </span>
      )}
      {none && (
        <p id="upload-bank-none" className="upload-bank-none" data-bank-none>
          {connected
            ? "No bank account is linked. Link one in Settings, under Bank connection."
            : "Connect a bank in Settings to fetch from it."}
        </p>
      )}
    </div>
  );
}

/* ---- the upload step: one box for every statement ----------------------
   Two ways in under one list of files: statements first, then an "or", then
   Fetch from bank (BankFetch; only when the bridge has a bank connection at
   all, else the drop zone is alone). Files dropped on the box, or chosen
   from its picker, are held here and listed in it, not sent: which account
   each is for is asked once, for all of them, when Review is pressed
   (AssignDialog). The files already in the month's upload, dropped or
   fetched, are listed with them, across both columns, with the account they
   went to, and can still be removed. Review with nothing held goes straight
   on. */
const NO_BANK = { encryptionAvailable: true, hasKey: false, accounts: [] };

function UploadStep({ review, month, period, today, onChanged, onReview, onAsking }) {
  const { imports } = useStore();
  const [held, setHeld] = useState([]);
  const nextKey = useRef(0);
  const [over, setOver] = useState(false);
  const [error, setError] = useState(null);
  // The held files with their starting account while the dialog is open.
  const [asking, setAsking] = useState(null);
  const [reading, setReading] = useState(false);
  // The bank connection's status; null only when the bridge has no bank
  // connection, and then there is no fetch column at all. Until it is read,
  // or when it cannot be (a damaged key file), it is "nothing linked", so the
  // box opens split and the column shows greyed rather than vanishing.
  const [bank, setBank] = useState(() => (imports.canFetchFromBank() ? NO_BANK : null));
  useEffect(() => {
    let live = true;
    imports.bankStatus()
      .then((st) => { if (live) setBank(st); })
      .catch(() => { if (live) setBank(imports.canFetchFromBank() ? NO_BANK : null); });
    return () => { live = false; };
  }, [imports]);
  // review.accounts is every account in the app, so this only drops a link
  // left pointing at an account deleted since: there is nothing to fetch into.
  const bankTargets = bank && bank.hasKey
    ? bank.accounts.filter((a) => a.linkedAccountId != null
        && review.accounts.some((e) => Number(e.account.id) === a.linkedAccountId))
    : [];

  const inBatch = review.accounts.flatMap((e) => e.files.map((f) => ({ ...f, account: e.account })));
  const total = held.length + inBatch.length;

  const hold = (files) => {
    if (!files.length) return;
    setHeld((h) => [...h, ...files.map((file) => ({ key: nextKey.current++, file }))]);
  };
  const letGo = (key) => setHeld((h) => h.filter((x) => x.key !== key));

  const remove = async (file) => {
    setError(null);
    try { await imports.removeFile(file.id); } catch (err) { setError(err.message); }
    await onChanged();
  };

  const open = (lines) => { setAsking(lines); onAsking(!!lines); };

  const startReview = async () => {
    if (held.length === 0) { onReview(); return; }
    setReading(true);
    const known = new Set(review.accounts.map((e) => String(e.account.id)));
    const lines = [];
    for (const h of held) {
      let guess = null;
      try { guess = await imports.guessAccount(h.file); } catch { guess = null; }
      lines.push({ ...h, accountId: guess != null && known.has(String(guess)) ? String(guess) : "", error: null, need: null });
    }
    setReading(false);
    open(lines);
  };

  // A fetch from the bank adds its file as "Bank, YYYY-MM" (main/ipc/
  // bankSync.ts). Those are listed under the footer, the rest in the box.
  const isFetched = (f) => /^Bank, \d{4}-\d{2}$/.test(f.filename);
  const bankFiles = inBatch.filter(isFetched);
  const statementFiles = inBatch.filter((f) => !isFetched(f));
  const fileLine = (f) => (
    <li key={`f${f.id}`} className="upload-file" data-batch-file={f.id}>
      <Icons.copy size={14} className="upload-file-glyph" />
      <span className="upload-file-name truncate" title={f.filename}>{f.filename}</span>
      <span className="upload-file-account truncate">{f.account.name}</span>
      <span className="num upload-file-rows">{f.rowCount} {f.rowCount === 1 ? "row" : "rows"}</span>
      <button className="icon-btn compact subtle" onClick={() => remove(f)}
        aria-label={`Remove ${f.filename}`} title="Remove this file"><Icons.x size={14} /></button>
    </li>
  );

  const note = total === 0
    ? ""
    : held.length === 0
      ? `${inBatch.length} ${inBatch.length === 1 ? "file" : "files"} ready to review.`
      : `${held.length} ${held.length === 1 ? "file" : "files"} to add${inBatch.length ? `, ${inBatch.length} already in the upload` : ""}. You choose each one's account at Review.`;

  return (
    <>
      <section className="upload-box" data-upload-box aria-label="Add transactions">
        {statementFiles.length + held.length > 0 && (
          <ul className="upload-files">
            {statementFiles.map(fileLine)}
            {held.map((h) => (
              <li key={`h${h.key}`} className="upload-file is-held" data-held-file>
                <Icons.copy size={14} className="upload-file-glyph" />
                <span className="upload-file-name truncate" title={h.file.name}>{h.file.name}</span>
                <span className="upload-file-account">Not added yet</span>
                <button className="icon-btn compact subtle" onClick={() => letGo(h.key)}
                  aria-label={`Remove ${h.file.name}`} title="Remove this file"><Icons.x size={14} /></button>
              </li>
            ))}
          </ul>
        )}
        <div className="upload-sources">
          <div className="upload-source" data-upload-statements>
            {bank && <h3 className="eyebrow upload-source-title">Statements</h3>}
            <label className={cx("upload-drop", over && "is-over")}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); hold([...e.dataTransfer.files]); }}>
              <Icons.upload size={18} />
              <span>Drop CSV statements here, or</span>
              <span className="btn btn-sm upload-choose">Choose files</span>
              <input type="file" multiple accept=".csv,text/csv" className="sr-only"
                onChange={(e) => { const list = [...e.target.files]; e.target.value = ""; hold(list); }} />
            </label>
          </div>
          {bank && <div className="upload-or">or</div>}
          {bank && (
            <div className={cx("upload-source upload-bank-side", bankTargets.length === 0 && "is-disabled")} data-bank-side>
              <h3 className="eyebrow upload-source-title">Fetch from bank</h3>
              <BankFetch key={month} targets={bankTargets} connected={!!bank.hasKey} month={month} period={period} today={today}
                onChanged={onChanged} onError={setError} />
            </div>
          )}
        </div>
        {error && <Alert className="upload-box-error">{error}</Alert>}
      </section>
      <div className="upload-foot">
        <span className="upload-foot-note">{note}</span>
        <button className="btn btn-primary" disabled={total === 0 || reading} onClick={startReview}>
          {reading ? "Reading…" : "Review"} <Icons.right size={15} />
        </button>
      </div>
      {bankFiles.length > 0 && (
        <ul className="upload-files upload-files-bank" aria-label="Fetched from the bank">
          {bankFiles.map(fileLine)}
        </ul>
      )}
      {asking && (
        <AssignDialog held={asking} review={review} month={month} onChanged={onChanged}
          onSent={letGo}
          onCancel={() => open(null)}
          onDone={() => { open(null); onReview(); }} />
      )}
    </>
  );
}

const noop = () => {};

/* ---- previous imports --------------------------------------------------
   This month's imported batches, newest first, at the foot of the upload
   step: the date, the files and how many entries each still has, with
   Undo. Undo takes out exactly the entries that import wrote (even edited
   ones) and puts the upload back in progress with every choice intact, so it
   asks first. */
function PreviousImports({ history, onUndo }) {
  if (!history || history.length === 0) return null;
  return (
    <section className="upload-previous" data-previous-imports aria-label="Previous imports">
      <div className="eyebrow upload-previous-head">Previous imports</div>
      <div className="panel is-clipped">
        {history.map((h) => (
          <div key={h.id} className="upload-previous-row">
            <span className="num upload-previous-when">{shortDate(h.importedAt.slice(0, 10))}<span className="upload-previous-time">{h.importedAt.slice(11, 16)}</span></span>
            <span className="upload-previous-files truncate" title={h.filenames.join(", ")}>{h.filenames.join(", ")}</span>
            <span className="num upload-previous-count">{h.entries} {h.entries === 1 ? "entry" : "entries"}</span>
            <button className="btn btn-sm" aria-label={`Undo the import of ${shortDate(h.importedAt.slice(0, 10))}`}
              onClick={() => onUndo(h)}>Undo</button>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---- the sheet --------------------------------------------------------- */
/* Wider than the other drawers, because the review is two panes. */
const WIDTH = { key: "upload", width: 940, min: 720 };

/* 'today' is the day the sheet takes as today (a Date), for tests; left out,
   it is the computer's own day. */
function UploadSheet({ month, period, currency, today, onClose }) {
  const { imports, toast } = useStore();
  const [review, setReview] = useState(null);
  // 'upload' | 'review'. Decided once, on the first read: a pending upload
  // that already has rows reopens on Review, anything else on the box.
  const [step, setStep] = useState(null);

  const [history, setHistory] = useState([]);

  const load = useCallback(async () => {
    const [r, h] = await Promise.all([imports.review(month), imports.history(month)]);
    setReview(r);
    setHistory(h);
    setStep((s) => s || (r.batch && r.accounts.some((a) => a.rows.length > 0) ? "review" : "upload"));
    return r;
  }, [imports, month]);
  useEffect(() => { load(); }, [load]);

  // The confirmation open over the sheet, if any: { kind: 'discard' } or
  // { kind: 'undo', batch }. While one is open, or the upload step's "which
  // account" dialog is, Escape belongs to it, so the sheet's own close is
  // held off.
  const [ask, setAsk] = useState(null);
  const [assigning, setAssigning] = useState(false);
  const [busy, setBusy] = useState(false);

  const discard = async () => {
    setBusy(true);
    try {
      await imports.discard(review.batch.id);
      decisions.reset();
      setStep("upload");
    } catch (err) {
      toast(err.message, "error");
    }
    setBusy(false);
    setAsk(null);
    await load();
  };

  /* Undo puts the import back in progress, which makes it this month's upload
     again, so the sheet goes straight to its review. Refused while another
     upload is in progress; the reason is the backend's. */
  const undo = async () => {
    const batch = ask.batch;
    setBusy(true);
    try {
      await imports.undo(month, batch.id);
      setStep("review");
    } catch (err) {
      toast(err.message, "error");
    }
    setBusy(false);
    setAsk(null);
    await load();
  };

  /* Confirm writes the entries in one transaction; the store reads the month
     again, so the new entries and any £0 lines are on the page behind the
     sheet by the time it closes. The toast is the receipt. */
  const confirm = async () => {
    setBusy(true);
    try {
      const res = await imports.confirm(month, review.batch.id);
      toast(confirmReceipt(res, (cents) => fmt(currency, cents / 100)));
      onClose();
    } catch (err) {
      toast(err.message, "error");
      setBusy(false);
      await load();
    }
  };

  /* Every decision is one write and then a fresh read: the server works out
     what the row now is (its labels, its default tick) and the list follows
     that, rather than guessing at it here. A refused write is said in a toast,
     since it belongs to no one place on the review. */
  const updateRow = useCallback(async (row, patch) => {
    let ok = true;
    try { await imports.updateRow(row.id, patch); }
    catch (err) { ok = false; toast(err.message, "error"); }
    await load();
    return ok;
  }, [imports, load, toast]);
  const decisions = useDecisions(updateRow);

  return (
    <Sheet label="Upload transactions" className="quick-sheet upload-sheet" resize={WIDTH} closeLabel="Close the upload" onClose={ask || assigning ? noop : onClose}
      head={
        <div className="upload-head-id">
          <span className="upload-head-mark"><Icons.upload size={18} /></span>
          <div>
            <div className="upload-head-title">Upload transactions</div>
            <div className="upload-head-sub">Into {monthLabel(month).mo} {monthLabel(month).yr}</div>
          </div>
        </div>
      }>
      {review && step === "upload" && <UploadStep review={review} month={month} period={period} today={today} onChanged={load} onReview={() => setStep("review")} onAsking={setAssigning} />}
      {review && step === "review" && <ReviewStep review={review} currency={currency} decisions={decisions} onBack={() => setStep("upload")}
        busy={busy} onConfirm={confirm} onDiscard={() => setAsk({ kind: "discard" })} />}

      {/* Not beside a review: an import can't be undone while another is in progress. */}
      {review && step === "upload" && <PreviousImports history={history} onUndo={(batch) => setAsk({ kind: "undo", batch })} />}

      {ask && ask.kind === "undo" && (
        <ConfirmDialog title="Undo this import?" confirmLabel="Undo import"
          busy={busy} onClose={() => setAsk(null)} onConfirm={undo}>
          Takes out the {ask.batch.entries} {ask.batch.entries === 1 ? "entry" : "entries"} it wrote, including any you have edited since, and puts the upload back in progress with your choices, ready to review again.
        </ConfirmDialog>
      )}

      {ask && ask.kind === "discard" && (
        <ConfirmDialog title="Discard this upload?" confirmLabel="Discard upload" icon={<Icons.trash size={15} />}
          busy={busy} onClose={() => setAsk(null)} onConfirm={discard}>
          Every file and every choice you have made in this upload goes. Nothing in your budget changes, and you can upload the statements again.
        </ConfirmDialog>
      )}
    </Sheet>
  );
}

export { UploadSheet };
