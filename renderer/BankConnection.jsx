/* ============================================================
   Bank connection: fetch transactions from your bank instead of downloading
   statements. Backed by Enable Banking (main/ipc/bankSync.ts).

   Set up once: register your own application at enablebanking.com, give the
   app its id and private key, log in at your bank, and say which of your
   accounts each bank account is. The key is kept in the computer's keychain
   and never comes back to this screen.
   ============================================================ */
import React, { useCallback, useEffect, useRef, useState } from 'react';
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

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/* Registered with Enable Banking exactly as shown; copying avoids a typo. */
function RedirectUrl({ url, toast }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast("Redirect URL copied"); }
    catch { toast("Couldn't copy. Select the address and copy it by hand.", "error"); }
  };
  return (
    <span className="bank-redirect">
      <code className="bank-redirect-url">{url}</code>
      <button className="btn btn-sm" onClick={copy}><Icons.copy size={14} /> Copy</button>
    </span>
  );
}

function CredentialsForm({ status, onSaved, toast }) {
  const [appId, setAppId] = useState(status.appId || "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const pick = async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) setKey(await f.text());
  };
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await api.bankSyncSaveCredentials(appId, key));
      setKey("");
      toast("Saved in this computer's keychain");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bank-form">
      <label className="bank-field">
        <span className="set-sub">Application id</span>
        <input className="tinput" value={appId} onChange={(e) => setAppId(e.target.value)}
          placeholder="From the Enable Banking control panel" spellCheck={false} autoComplete="off" />
      </label>
      <label className="bank-field">
        <span className="set-sub">Private key {status.appId && "(saved; paste a new one to replace it)"}</span>
        <textarea className="tinput bank-key" value={key} onChange={(e) => setKey(e.target.value)} rows={4}
          placeholder="-----BEGIN PRIVATE KEY-----" spellCheck={false} autoComplete="off" />
      </label>
      <div className="bank-actions">
        <button className="btn" onClick={() => fileRef.current.click()}><Icons.folder size={15} /> Choose .pem file…</button>
        <input ref={fileRef} type="file" accept=".pem,.key,text/plain" className="sr-only" onChange={pick} />
        <button className="btn btn-primary" onClick={save} disabled={busy || !appId.trim() || !key.trim()}>
          Save
        </button>
      </div>
    </div>
  );
}

function Connect({ onConnected, toast }) {
  const [country, setCountry] = useState("GB");
  const [banks, setBanks] = useState(null);
  const [bank, setBank] = useState("");
  const [loading, setLoading] = useState(false);
  const [waiting, setWaiting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const list = await api.bankSyncBanks(country);
      setBanks(list);
      setBank(list[0] || "");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setLoading(false);
    }
  };
  const connect = async () => {
    setWaiting(true);
    try {
      onConnected(await api.bankSyncConnect(bank, country));
      toast("Bank connected. Link its accounts to yours below.");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setWaiting(false);
    }
  };

  if (waiting) {
    return (
      <div className="bank-actions">
        <span className="set-sub">Finish the login in your browser, then come back here.</span>
        <button className="btn btn-ghost btn-quiet" onClick={() => api.bankSyncCancel()}>Cancel</button>
      </div>
    );
  }
  return (
    <div className="bank-actions">
      <input className="tinput bank-country" value={country} maxLength={2} aria-label="Country, two letters"
        onChange={(e) => { setCountry(e.target.value.toUpperCase()); setBanks(null); }} />
      {!banks && <button className="btn" onClick={load} disabled={loading || country.length !== 2}>
        {loading ? "Loading…" : "Find banks"}</button>}
      {banks && (
        <>
          <select className="btn account-select" aria-label="Bank" value={bank} onChange={(e) => setBank(e.target.value)}>
            {banks.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <button className="btn btn-primary" onClick={connect} disabled={!bank}>Connect…</button>
        </>
      )}
    </div>
  );
}

function BankConnectionSection({ accounts, toast }) {
  const [status, setStatus] = useState(null);
  const available = can("bankSyncStatus");

  const refresh = useCallback(async () => {
    try { setStatus(await api.bankSyncStatus()); }
    catch (err) { console.error("bank-sync:status failed", err); setStatus({ error: err.message }); }
  }, []);
  useEffect(() => { if (available) refresh(); }, [available, refresh]);

  if (!available || !status) return null;
  if (status.error) {
    return (<><Section title="Bank connection" /><div className="panel"><Alert>{status.error}</Alert></div></>);
  }

  const act = async (fn, done) => {
    try { setStatus(await fn()); if (done) toast(done); } catch (err) { toast(err.message, "error"); }
  };

  return (
    <>
      <Section title="Bank connection" />
      <div className="panel is-feature">
        {!status.encryptionAvailable && (
          <Alert>This computer has no keychain to keep the key in (on Linux, a secret service such as GNOME Keyring or KWallet), so the bank connection can't be set up.</Alert>
        )}
        <Row title="Your Enable Banking application"
          sub={<>Register a free application at enablebanking.com (Production, then "Activate by linking accounts"). Use this as its redirect URL:</>}>
          <RedirectUrl url={status.redirectUrl} toast={toast} />
        </Row>
        {status.encryptionAvailable && (
          <Row title={status.appId ? "Application id and key" : "Add your application id and key"}
            sub="Kept in this computer's keychain, never in the budget file or its backups.">
            <CredentialsForm status={status} onSaved={setStatus} toast={toast} />
          </Row>
        )}
        {status.appId && !status.connected && (
          <Row title="Connect your bank" sub="You log in at your bank's own page. This app never sees your bank password.">
            <Connect onConnected={setStatus} toast={toast} />
          </Row>
        )}
        {status.connected && (
          <>
            <Row title={`Connected to ${status.bank.name}`}
              sub={status.expired
                ? "This connection has expired. Disconnect and connect again."
                : status.validUntil ? `Access lasts until ${day(status.validUntil)}.` : null}>
              <button className="btn" onClick={() => act(() => api.bankSyncDisconnect(), "Bank disconnected")}>Disconnect</button>
            </Row>
            <Row title="Which account is which" sub="Each bank account fetches into the account you choose.">
              <div className="bank-links">
                {status.accounts.map((a) => (
                  <label key={a.uid} className="bank-link">
                    <span className="truncate">{a.label}</span>
                    <select className="btn btn-sm account-select" aria-label={`Account for ${a.label}`}
                      value={a.linkedAccountId ?? ""}
                      onChange={(e) => act(() => api.bankSyncLink(a.uid, e.target.value === "" ? null : Number(e.target.value)))}>
                      <option value="">Don't fetch</option>
                      {accounts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </Row>
          </>
        )}
        {status.appId && (
          <Row title="Forget the key" sub="Removes the application id, key and bank connection from this computer.">
            <button className="btn btn-ghost btn-quiet" onClick={() => act(() => api.bankSyncForget(), "Forgotten")}>Forget</button>
          </Row>
        )}
      </div>
    </>
  );
}

export { BankConnectionSection };
