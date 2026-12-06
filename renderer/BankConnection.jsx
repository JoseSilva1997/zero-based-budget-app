/* ============================================================
   Bank connection: fetch transactions from your bank instead of downloading
   statements, through BankSync (main/ipc/bankSync.ts).

   You connect your bank in BankSync itself. Here you give the app a
   read-only BankSync API key, name each bank account as you like, and say
   which of your accounts it fetches into. The key is kept in the computer's
   keychain and never comes back to this screen.

   The Settings page titles this section, so it draws no heading of its own.
   ============================================================ */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Spinner, TextInline } from './ui/index.js';
import { api, can } from './lib/api.js';

/* The longest name a bank account takes; main/bank/sync.ts NAME_MAX. */
const NAME_MAX = 60;

function Row({ title, sub, className = "", children }) {
  return (
    <div className={`set-row set-item ${className}`}>
      <div>
        <div className="set-title">{title}</div>
        {sub && <div className="set-sub">{sub}</div>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

function KeyForm({ hasKey, onSaved, toast }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const st = await api.bankSyncSaveKey(key);
      onSaved(st);
      setKey("");
      toast(`Key saved. BankSync shows ${st.accounts.length} ${st.accounts.length === 1 ? "account" : "accounts"}.`);
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bank-form">
      <input className="tinput" type="password" value={key} onChange={(e) => setKey(e.target.value)}
        placeholder={hasKey ? "Paste a new key to replace the saved one" : "bsk_…"} aria-label="BankSync API key"
        spellCheck={false} autoComplete="off" />
      <button className="btn btn-primary" onClick={save} disabled={busy || !key.trim()}>
        {busy ? "Checking…" : "Save key"}
      </button>
    </div>
  );
}

function BankConnectionSection({ accounts, toast }) {
  const [status, setStatus] = useState(null);
  // How many writes are out. A count, not a flag: a quick write settling
  // while a refresh is still out must not free the controls under it.
  const [pending, setPending] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const available = can("bankSyncStatus");

  const load = useCallback(async () => {
    try { setStatus(await api.bankSyncStatus()); }
    catch (err) { console.error("bank-sync:status failed", err); setStatus({ error: err.message }); }
  }, []);
  useEffect(() => { if (available) load(); }, [available, load]);

  if (!available || !status) return null;

  const busy = pending > 0;
  const act = async (fn, done) => {
    setPending((n) => n + 1);
    try { setStatus(await fn()); if (done) toast(done); }
    catch (err) { toast(err.message, "error"); }
    finally { setPending((n) => n - 1); }
  };
  const refresh = async () => {
    setRefreshing(true);
    try { await act(() => api.bankSyncRefresh(), "Account list refreshed"); }
    finally { setRefreshing(false); }
  };
  // An empty name goes back to BankSync's label (main/bank/sync.ts rename).
  const rename = (a, name) => {
    if (name === a.label || (!name && a.label === a.bankLabel)) return;
    act(() => api.bankSyncRename(a.key, name));
  };

  return (
    <div className="panel is-feature">
      {status.error && <Alert>{status.error}</Alert>}
      {!status.error && !status.encryptionAvailable && (
        <Alert>This computer has no keychain to keep the key in (on Linux, a secret service such as GNOME Keyring or KWallet), so the bank connection can't be set up.</Alert>
      )}
      {!status.error && status.encryptionAvailable && (
        <>
          <Row title="BankSync API key"
            sub="Connect your bank in BankSync, then make a key with only the banks:read scope (Settings, Developers). It is kept in this computer's keychain, never in the budget file or its backups.">
            <KeyForm hasKey={status.hasKey} onSaved={setStatus} toast={toast} />
          </Row>
          {status.hasKey && (
            <Row title="Which account is which" className="bank-which"
              sub="Each bank account fetches into the account you choose, and several can share one, such as the pots a bank splits your money into. Click a name to rename it; clear it to go back to BankSync's. BankSync refreshes UK banks about once a day.">
              <div className="bank-links">
                {status.accounts.length === 0 && <span className="set-sub">BankSync shows no accounts. Connect a bank there, then refresh.</span>}
                {status.accounts.map((a) => (
                  <div key={a.key} className="bank-link">
                    <TextInline value={a.label} placeholder={a.bankLabel || ""} allowEmpty
                      col="bankAccountName" label={`Name for ${a.label}`} className="bank-link-name"
                      maxLength={NAME_MAX} disabled={busy} onCommit={(v) => rename(a, v)} />
                    <select className="btn btn-sm bank-link-select" aria-label={`Account for ${a.label}`}
                      value={a.linkedAccountId ?? ""} disabled={busy}
                      onChange={(e) => act(() => api.bankSyncLink(a.key, e.target.value === "" ? null : Number(e.target.value)))}>
                      <option value="">Don't fetch</option>
                      {accounts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </div>
                ))}
                <div className="bank-actions">
                  {/* The label stays in the box, hidden while the spinner sits over
                      it, so the button keeps its width; aria-label keeps its name. */}
                  <button className="btn btn-sm" disabled={busy} aria-busy={refreshing || undefined}
                    aria-label="Refresh list" onClick={refresh}>
                    <span className="btn-label">Refresh list</span>{refreshing && <Spinner />}
                  </button>
                  <button className="btn btn-sm btn-ghost btn-quiet" disabled={busy}
                    onClick={() => act(() => api.bankSyncForget(), "Key removed")}>Remove key</button>
                </div>
              </div>
            </Row>
          )}
        </>
      )}
    </div>
  );
}

export { BankConnectionSection };
