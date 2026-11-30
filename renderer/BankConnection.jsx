/* ============================================================
   Bank connection: fetch transactions from your bank instead of downloading
   statements, through BankSync (main/ipc/bankSync.ts).

   You connect your bank in BankSync itself. Here you give the app a
   read-only BankSync API key, and say which of your accounts each bank
   account fetches into. The key is kept in the computer's keychain and never
   comes back to this screen.
   ============================================================ */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Icons, Section } from './ui/index.js';
import { api, can } from './lib/api.js';

function Row({ title, sub, children }) {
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
      <div className="bank-actions">
        <button className="btn btn-primary" onClick={save} disabled={busy || !key.trim()}>
          {busy ? "Checking…" : "Save key"}
        </button>
      </div>
    </div>
  );
}

function BankConnectionSection({ accounts, toast }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const available = can("bankSyncStatus");

  const load = useCallback(async () => {
    try { setStatus(await api.bankSyncStatus()); }
    catch (err) { console.error("bank-sync:status failed", err); setStatus({ error: err.message }); }
  }, []);
  useEffect(() => { if (available) load(); }, [available, load]);

  if (!available || !status) return null;

  const act = async (fn, done) => {
    setBusy(true);
    try { setStatus(await fn()); if (done) toast(done); }
    catch (err) { toast(err.message, "error"); }
    finally { setBusy(false); }
  };

  return (
    <>
      <Section title="Bank connection" />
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
              <Row title="Which account is which"
                sub="Each bank account fetches into the account you choose. BankSync refreshes UK banks about once a day.">
                <div className="bank-links">
                  {status.accounts.length === 0 && <span className="set-sub">BankSync shows no accounts. Connect a bank there, then refresh.</span>}
                  {status.accounts.map((a) => (
                    <label key={a.key} className="bank-link">
                      <span className="truncate">{a.label}</span>
                      <select className="btn btn-sm account-select" aria-label={`Account for ${a.label}`}
                        value={a.linkedAccountId ?? ""} disabled={busy}
                        onChange={(e) => act(() => api.bankSyncLink(a.key, e.target.value === "" ? null : Number(e.target.value)))}>
                        <option value="">Don't fetch</option>
                        {accounts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </label>
                  ))}
                  <div className="bank-actions">
                    <button className="btn btn-sm" disabled={busy} onClick={() => act(() => api.bankSyncRefresh(), "Account list refreshed")}>
                      Refresh list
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
    </>
  );
}

export { BankConnectionSection };
