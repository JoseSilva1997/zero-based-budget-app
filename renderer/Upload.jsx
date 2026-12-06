/* ============================================================
   Upload transactions - the sheet that turns bank statements into entries.

   Two steps in one sheet. Upload: one drop zone for every statement, which
   holds the CSVs dropped on it until Review, and then asks in one dialog
   which account each is for (started on the backend's guess) before sending
   them. Review: every parsed row in one list, a separator per
   account and the transfers gathered at the foot, with the classifier's
   guess and the labels that say why a row is or is not ticked. Confirm writes the ticked rows as entries in the month
   you are on.

   The review is the server's, recomputed on every read (classifier, labels,
   duplicates), so after any change the sheet reads it again rather than
   patching its own copy. Only the over-plan line is worked out here, because
   it has to follow every tick as it happens.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AnchoredMenu, ConfirmDialog, DatePick, EmptyState, Icons, Modal, Sheet, TextInline } from './ui/index.js';
import { confirmReceipt, cx, fetchWindow, fmt, importOutcome, isBlocked, isInert, labelCounts, monthLabel, onlyOutOfMonth, shortDate, sinkBlocked, splitTransfers } from './lib/index.js';
import { MONTH_NAMES } from './lib/dates.js';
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

/* ---- one row of the review --------------------------------------------
   The bank's facts (date, amount) are shown and never edited: they are fixed
   on the entry after import if they need fixing. What is yours to decide is
   the tick, the name, the category and the entry's note. The note sits on a
   line under the row, opened from its actions and kept open once written; a
   row that writes no entry of its own (matched, a transfer, blocked, money
   back) takes none.

   Money in has no category of its own. A refund takes its purchase's, and
   nets against it; money back is income. Where a "Same as existing" would
   be, its menu has "Refund of…": the purchases it could be, a search for
   any other, and "No purchase". A row with a purchase says "Refund of H&M,
   27 Oct" where its labels would be. */
function ReviewRow({ row, review, currency, onUpdate, lockTransfers }) {
  // Blocked: cannot be ticked. Inert: nothing about it can be changed, so it
  // is dimmed and sunk. They differ only for a row waiting on a category.
  const blocked = isBlocked(row);
  const inertRow = isInert(row);
  const transfer = row.kind === "transfer";
  const linkedId = row.decisions.linkedEntryId;
  const linked = linkedId != null ? (row.duplicates.find((d) => d.id === linkedId) || { id: linkedId, name: null, spentOn: null }) : null;
  const [picking, setPicking] = useState(false);
  const [noting, setNoting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const menuBtn = useRef(null);
  const inert = inertRow || !!linked;
  const moneyIn = row.direction === "credit";
  const note = row.decisions.note || "";
  const notable = !inert && !transfer && (!moneyIn || row.writesAs === "refund");
  const noteOpen = notable && (noting || note !== "");
  const noteLine = useRef(null);
  useEffect(() => {
    if (noting) noteLine.current?.querySelector("input")?.focus();
  }, [noting]);

  const link = (d) => { setPicking(false); onUpdate(row, { linkedEntryId: d.id }); };
  const refundCell = moneyIn && row.refund && !transfer && !inertRow;
  /* Every row ends in the same two buttons: the note, and a menu with the
     row's other options (Transfer, Refund of…, Same as existing…, Unlink).
     The pencil stays in place, disabled, on a row that writes no entry of
     its own, so the menu button never shifts between rows. */
  const options = [];
  if (linked) {
    options.push({ key: "unlink", attr: { "data-unlink": "", "aria-label": `Unlink ${row.name}` }, text: "Unlink",
      hint: "Import it as its own entry", run: () => onUpdate(row, { linkedEntryId: null }) });
  } else {
    if (moneyIn && !inertRow && !transfer) {
      options.push({ key: "refund", attr: { "data-refund-of": "" }, text: "Refund of…",
        hint: "Choose the purchase this money gives back for", run: () => setPicking(true) });
    }
    if (row.duplicates.length > 0 && !inertRow) {
      options.push({ key: "same", attr: { "data-same": "" }, text: "Same as existing…",
        hint: "Match a spend you already typed in", run: () => setPicking(true) });
    }
    // Excludes the row and teaches the classifier that this payee is a transfer.
    options.push({ key: "transfer", attr: { "data-transfer": "", "aria-pressed": transfer }, text: "Transfer",
      checked: transfer, disabled: inertRow && !transfer,
      hint: transfer ? "Treat this as spending again" : "Money moved between your own accounts",
      run: () => onUpdate(row, { kind: transfer ? "spend" : "transfer" }) });
  }
  const actions = (
    <span className="upload-actions">
      <button type="button" className={cx("icon-btn compact subtle", noteOpen && "is-open")} disabled={!notable}
        aria-label={`Add a note to ${row.name}`} aria-expanded={noteOpen}
        title={notable ? "Note" : "This row writes no entry of its own, so it takes no note"}
        onClick={() => setNoting((n) => !n || note !== "")}><Icons.edit size={14} /></button>
      <button ref={menuBtn} type="button" data-row-menu className={cx("icon-btn compact subtle", (menuOpen || picking) && "is-open")}
        aria-label={`More for ${row.name}`} aria-expanded={menuOpen} title="More"
        onClick={() => (picking ? setPicking(false) : setMenuOpen((o) => !o))}><Icons.down size={14} /></button>
      {menuOpen && (
        <AnchoredMenu anchorRef={menuBtn} className="upload-row-menu" label={`Options for ${row.name}`} onClose={closeMenu}>
          {(close) => options.map((o, i) => (
            <button key={o.key} type="button" className="move-menu-item" autoFocus={i === 0} disabled={o.disabled} {...o.attr}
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
  );

  return (
    <>
      <div className={cx("upload-row", inertRow && "is-blocked", linked && "is-linked")} data-row-id={row.id}>
        {/* A transfer is never ticked. Unless transfers are locked, ticking
            one makes it a spend again, ticked: it is imported once it has a
            category. */}
        <input type="checkbox" className="upload-tick" checked={row.included && !blocked && !linked && !transfer}
          disabled={blocked || !!linked || (transfer && lockTransfers)}
          aria-label={`Import ${row.name}`}
          title={transfer ? (lockTransfers ? "Transfers are locked: unlock them above the list, or use Transfer in the row's menu" : "Import this as spending") : undefined}
          onChange={() => onUpdate(row, transfer ? { kind: "spend", included: true } : { included: !row.included })} />
        <span className="num upload-date">{shortDate(row.spentOn)}</span>
        <TextInline value={row.name} className="upload-name" label={`Name for ${row.name}`}
          onCommit={(v) => { if (v !== row.name) onUpdate(row, { name: v }); }} />
        {moneyIn ? (
          <span className="upload-destination truncate">
            {transfer || inertRow || row.writesAs !== "refund" ? ""
              : (review.categories.find((c) => c.id === row.categoryId) || { name: row.refund?.purchase.categoryName || "" }).name}
          </span>
        ) : (
          <CategoryPicker row={row} categories={review.categories} disabled={inert || transfer}
            onChange={(categoryId) => onUpdate(row, { categoryId })} />
        )}
        <span className={cx("num upload-amount", moneyIn && "is-in")}>{row.amountCents == null ? "" : fmt(currency, (moneyIn ? 1 : -1) * row.amountCents / 100, { sign: true })}</span>
        {refundCell ? (
          /* The purchase runs on up to the actions, not just the labels column. */
          <span className="upload-tail">
            <RefundOf row={row} />
            {actions}
          </span>
        ) : (
          <>
            {linked ? (
              <span className="upload-linked truncate">
                <Icons.check size={13} />
                Same as {linked.name || "an existing entry"}{linked.spentOn ? `, ${shortDate(linked.spentOn)}` : ""}
              </span>
            ) : <LabelChips row={row} />}
            {actions}
          </>
        )}
      </div>
      {noteOpen && (
        <div className="upload-note" data-note-for={row.id} ref={noteLine}>
          <TextInline value={note} allowEmpty className="upload-note-field" label={`Note on ${row.name}`}
            placeholder="Add a note"
            onCommit={(v) => {
              if (v !== note) onUpdate(row, { note: v || null });
              if (!v) setNoting(false);
            }} />
        </div>
      )}
      {picking && moneyIn && (
        <RefundCandidates row={row} currency={currency}
          onPick={(refundOf) => { setPicking(false); onUpdate(row, { refundOf }); }} />
      )}
      {picking && !linked && !moneyIn && (
        <div className="upload-candidates" data-candidates-for={row.id} role="group" aria-label={`Entries ${row.name} may be the same as`}>
          <div className="eyebrow upload-candidates-head">Already in this month</div>
          {row.duplicates.map((d) => (
            <div key={d.id} className="upload-candidate">
              <span className="num upload-date">{shortDate(d.spentOn)}</span>
              <span className="upload-candidate-name truncate">{d.name || "Unnamed"}</span>
              <span className="upload-candidate-cat truncate">{d.categoryName}</span>
              <span className="num upload-amount">{fmt(currency, -d.amountCents / 100)}</span>
              <button type="button" className="btn btn-sm" aria-label={`Match to ${d.name || "this entry"}`}
                onClick={() => link(d)}>Match</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

const monthShort = (key) => MONTH_NAMES[Number(key.slice(5, 7)) - 1].slice(0, 3);

/* What money in gives back for, where a matched row says what it matched:
   a green "Refund" chip then "of H&M, 5 Sep", or for a purchase in an
   earlier month "Money back" then "for H&M, 5 Sep" (it counts as income
   this month, not against September's line). Any other label follows. */
function RefundOf({ row }) {
  const p = row.refund.purchase;
  // The words say what the row is, so no "Refund" or "Money back" chip
  // repeats them. Any
  // other label follows the purchase. Choosing another is in the row's menu.
  const rest = row.labels.filter((l) => SEVERITY_CLASS[l.severity] && l.key !== "refund" && l.key !== "money_back");
  return (
    <span className="upload-chips upload-refund" data-refund-for={row.id}>
      <span className="upload-linked truncate" title={row.refund.suggested ? "Suggested: the likeliest purchase from this shop" : undefined}>
        Refund of {p.name}, {shortDate(p.spentOn)}
      </span>
      {rest.map((l) => <span key={l.key} className={cx("upload-chip", chipClass(l))}>{l.text}</span>)}
    </span>
  );
}

/* The purchases money in could be a refund of, best first, and "No
   purchase" (plain money in: money back if ticked). The one in use is marked
   rather than offered. A purchase in an earlier month says which: its
   refund is money back here, not a refund on that month's line.

   Under the suggestions, a search finds any other purchase, whatever the
   shop or card: cashback or someone paying you back names no shop. It lists
   recent purchases as it opens and narrows as you type. */
const SEARCH_DELAY = 150;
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

/* The labels that say why a row is or is not ticked, as chips coloured by
   severity: Ember for a row that cannot be imported, Lantern Amber for one to
   look at first, neutral for a plain note, and no chip at all for 'ok'. This
   is the one place a warning hue appears, a named exception to The One
   Failure Rule (DESIGN.md). The words are the second channel, so colour is
   never the only thing telling two chips apart. A row that could not be read
   carries the reason on its chip, since the chip itself only says that it
   could not. */
const SEVERITY_CLASS = { block: "is-block", warn: "is-warn", info: "is-info" };
/* Money in is green whatever its severity: the chip says money arrived, and
   the words say what it will be. */
const MONEY_IN = new Set(["credit", "refund", "money_back"]);
const chipClass = (l) => (MONEY_IN.has(l.key) ? "is-in" : SEVERITY_CLASS[l.severity]);
function LabelChips({ row }) {
  const shown = row.labels.filter((l) => SEVERITY_CLASS[l.severity]);
  return (
    <span className="upload-chips">
      {shown.map((l) => (
        <span key={l.key} className={cx("upload-chip", chipClass(l))}
          title={l.key === "parse_error" && row.parseError ? row.parseError : undefined}>{l.text}</span>
      ))}
    </span>
  );
}

/* The category picker: a native select, redrawn like every select in the
   app, grouped by group as quick entry's item picker is. This month's lines
   come first (the server lists them first); a category the month has no
   line for is still offered, under its group marked as such, since picking
   it is how a line gets created at £0. */
function CategoryPicker({ row, categories, disabled, onChange }) {
  const groups = [];
  for (const c of categories) {
    const key = `${c.inMonth ? "in" : "out"}:${c.groupId}`;
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, label: c.inMonth ? c.groupName : `${c.groupName} · not this month`, items: [] }));
    g.items.push(c);
  }
  return (
    <select className={cx("tinput sel upload-category", row.categoryId == null && "is-empty")}
      value={row.categoryId == null ? "" : String(row.categoryId)} disabled={disabled}
      aria-label={`Category for ${row.name}`}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
      <option value="">No category</option>
      {groups.map((g) => (
        <optgroup key={g.key} label={g.label}>
          {g.items.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/* One account's run of rows, under a separator that names the account and
   its bank, with the count kept quiet beside them.

   A statement covering many months brings hundreds of rows whose only
   warning is that they fall outside this one; those fold under a disclosure
   at the foot of the section, closed until asked for, so the month's own
   rows are what the list is about. A filter shows exactly what it found, so
   while one is on nothing folds.

   The count is the account's rows less its transfers, filter or no filter:
   the transfers are counted in their own section, at the foot. */
function AccountSection({ entry, rows, folding, review, currency, onUpdate, lockTransfers }) {
  const { account, bank } = entry;
  const [open, setOpen] = useState(false);
  const outside = folding ? rows.filter(onlyOutOfMonth) : [];
  const shown = folding ? rows.filter((r) => !onlyOutOfMonth(r)) : rows;
  const own = entry.rows.filter((r) => r.kind !== "transfer").length;
  const draw = (r) => <ReviewRow key={r.id} row={r} review={review} currency={currency} onUpdate={onUpdate} lockTransfers={lockTransfers} />;
  return (
    <section className="upload-section" data-account-section={account.id} aria-label={`${account.name} rows`}>
      <div className="upload-separator" data-account-separator>
        <span className="upload-separator-name">{account.name}</span>
        {bank && <span className="upload-separator-bank">{bank.name}</span>}
        <span className="num upload-separator-count">{own} {own === 1 ? "row" : "rows"}</span>
      </div>
      {sinkBlocked(shown).map(draw)}
      {outside.length > 0 && (
        <>
          <button type="button" className={cx("upload-fold", open && "is-open")} data-out-of-month
            aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <Icons.right size={14} className="upload-fold-caret" />
            <span className="num">{outside.length}</span> {outside.length === 1 ? "row" : "rows"} outside this month
          </button>
          {open && sinkBlocked(outside).map(draw)}
        </>
      )}
    </section>
  );
}

/* Every transfer in the review, from every account, in one section at the
   foot of the list. A transfer is money moving between the household's own
   accounts: it writes nothing, so it is set apart from the spending rather
   than left among it. It folds the way rows outside the month do, behind a
   disclosure that says how many, closed until asked for; under a filter it
   starts open, since a filter shows exactly what it found. Opened, each
   account's transfers sit under a quiet line naming it, since the account
   separators no longer frame them. The rows are the same rows as anywhere
   else in the review. */
function TransfersSection({ groups, open, onToggle, review, currency, onUpdate, lockTransfers }) {
  const count = groups.reduce((n, g) => n + g.rows.length, 0);
  return (
    <section className="upload-section upload-transfers" data-transfers aria-label="Transfers">
      <button type="button" className={cx("upload-fold", open && "is-open")} data-transfers-fold
        aria-expanded={open} onClick={onToggle}>
        <Icons.right size={14} className="upload-fold-caret" />
        <span className="num">{count}</span> {count === 1 ? "transfer" : "transfers"}
      </button>
      {open && groups.map(({ entry, rows }) => (
        <div key={entry.account.id} className="upload-transfers-account" data-transfers-account={entry.account.id}>
          <div className="upload-transfers-from">
            <span className="upload-transfers-name" data-transfers-account-name>{entry.account.name}</span>
            {entry.bank && <span>{entry.bank.name}</span>}
          </div>
          {sinkBlocked(rows).map((r) => <ReviewRow key={r.id} row={r} review={review} currency={currency} onUpdate={onUpdate} lockTransfers={lockTransfers} />)}
        </div>
      ))}
    </section>
  );
}

/* The filter row: one chip per label in the review, with its count, across
   every account. One filter at a time; pressing the lit one again clears it.
   These carry no severity colour - they are controls, and the colour belongs
   to the chips on the rows they find. */
function FilterChips({ counts, active, onPick }) {
  if (counts.length === 0) return null;
  return (
    <div className="upload-filters" data-filters role="group" aria-label="Show only rows labelled">
      {counts.map((c) => (
        <button key={c.key} type="button" data-filter={c.key} aria-pressed={active === c.key}
          className={cx("upload-filter", active === c.key && "is-on")}
          onClick={() => onPick(active === c.key ? null : c.key)}>{c.text} · {c.count}</button>
      ))}
    </div>
  );
}

/* ---- the review step --------------------------------------------------- */
function ReviewStep({ review, currency, busy, onUpdate, onBack, onDiscard, onConfirm }) {
  const { state, dispatch } = useStore();
  const lockTransfers = state.settings.lockTransfers === true;
  const [filter, setFilter] = useState(null);
  // The Transfers section's open state: null until it is pressed, and then
  // whatever it was pressed to. Held here rather than in the section, so it
  // outlives the section going while it has no rows. Each new filter puts it
  // back to its default.
  const [transfersOpen, setTransfersOpen] = useState(null);
  const counts = labelCounts(review.accounts);
  // A filter whose last row has gone (ticked, re-labelled) lets go by itself.
  const active = counts.some((c) => c.key === filter) ? filter : null;
  const { sections, transfers } = splitTransfers(review.accounts
    .map((entry) => ({ entry, rows: active ? entry.rows.filter((r) => r.labels.some((l) => l.key === active)) : entry.rows })));
  const showTransfers = transfersOpen ?? !!active;
  const pickFilter = (key) => { setFilter(key); setTransfersOpen(null); };
  return (
    <div data-review className="upload-review">
      {/* The filters on the left; on the right, a preference that holds for
          every upload. It is drawn as a filter chip is (pressed, not
          coloured), since it is a switch of the same weight. */}
      <div className="upload-toolbar">
        <FilterChips counts={counts} active={active} onPick={pickFilter} />
        <button type="button" data-lock-transfers aria-pressed={lockTransfers}
          className={cx("upload-filter upload-lock", lockTransfers && "is-on")}
          title={lockTransfers ? "Transfers can't be ticked. Press to let a tick import one as spending." : "Ticking a transfer imports it as spending. Press to stop that."}
          onClick={() => dispatch({ type: "updateSettings", patch: { lockTransfers: !lockTransfers } })}>
          Lock transfers
        </button>
      </div>
      {sections.length === 0 && transfers.length === 0 ? (
        <EmptyState icon={Icons.copy} inline>None of these files had a transaction in them to review.</EmptyState>
      ) : (
        <div className="panel is-clipped upload-list">
          {sections.map(({ entry, rows }) => (
            <AccountSection key={entry.account.id} entry={entry} rows={rows} folding={!active} review={review} currency={currency} onUpdate={onUpdate} lockTransfers={lockTransfers} />
          ))}
          {transfers.length > 0 && (
            <TransfersSection groups={transfers} open={showTransfers} onToggle={() => setTransfersOpen(!showTransfers)}
              review={review} currency={currency} onUpdate={onUpdate} lockTransfers={lockTransfers} />
          )}
        </div>
      )}
      <ReviewFoot review={review} currency={currency} busy={busy} onBack={onBack} onDiscard={onDiscard} onConfirm={onConfirm} />
    </div>
  );
}

/* The review's footer. Confirm, with what it will do said quietly beside it,
   and next to that what the month will be over by once it has: per category,
   worked out here from the ticks as they stand, in the failure hue because
   over plan is the failure. It also catches a row in the wrong category - a
   line that suddenly goes over is usually one. */
function ReviewFoot({ review, currency, busy, onBack, onDiscard, onConfirm }) {
  const out = importOutcome(review);
  const money = (cents) => fmt(currency, cents / 100);
  const parts = [`${out.count} ${out.count === 1 ? "entry" : "entries"} · ${money(out.totalCents)}`];
  if (out.refunds) parts.push(`${out.refunds} ${out.refunds === 1 ? "refund" : "refunds"} · ${money(out.refundCents)}`);
  if (out.moneyBack) parts.push(`${money(out.moneyBackCents)} money back`);
  if (out.linked) parts.push(`${out.linked} matched`);
  if (out.learnt) parts.push(`${out.learnt} to learn from`);
  return (
    <div className="upload-foot upload-review-foot">
      <button className="link-btn upload-back" onClick={onBack}><Icons.left size={14} /> Back to files</button>
      <button className="btn btn-sm btn-ghost btn-quiet" onClick={onDiscard}><Icons.trash size={14} /> Discard</button>
      <span className="upload-foot-spacer" />
      {out.over.length > 0 && (
        <span className="upload-over" data-over-plan>
          Over plan after import: {out.over.map((o) => `${o.name} +${money(o.overCents)}`).join(", ")}
        </span>
      )}
      <span className="num upload-summary" data-confirm-summary>{parts.join(" · ")}</span>
      <button className="btn btn-primary" disabled={busy || (out.count === 0 && out.linked === 0 && out.learnt === 0 && out.refunds === 0 && out.moneyBack === 0)} onClick={onConfirm}>Confirm</button>
    </div>
  );
}

const noop = () => {};

/* ---- previous imports --------------------------------------------------
   This month's imported batches, newest first, at the foot of the sheet in
   both steps: the date, the files and how many entries each still has, with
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
    try { await imports.updateRow(row.id, patch); }
    catch (err) { toast(err.message, "error"); }
    await load();
  }, [imports, load, toast]);

  return (
    <Sheet label="Upload transactions" className="quick-sheet upload-sheet" closeLabel="Close the upload" onClose={ask || assigning ? noop : onClose}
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
      {review && step === "review" && <ReviewStep review={review} currency={currency} onUpdate={updateRow} onBack={() => setStep("upload")}
        busy={busy} onConfirm={confirm} onDiscard={() => setAsk({ kind: "discard" })} />}

      {review && <PreviousImports history={history} onUndo={(batch) => setAsk({ kind: "undo", batch })} />}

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
