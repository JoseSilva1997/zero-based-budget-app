/* ============================================================
   The bank connection, end to end: keep the application's key, log in at the
   bank, remember which of its accounts is which of yours, and fetch
   transactions as import rows.

   Everything outside the process (the keychain file, the API, the browser,
   the loopback listener, the clock) is passed in, so main/ipc/bankSync.ts
   wires the real ones and tests/bank-sync-electron.cjs wires fakes.
   ============================================================ */
import { clearSaved, readSaved, writeSaved, type Saved, type Secrets } from './credentials';
import {
  EnableBankingError,
  signJwt,
  type Credentials,
  type EbAccount,
  type EbSession,
} from './enableBanking';
import { toParsedRows, type EbTransaction } from './transactions';
import { newState, REDIRECT_URL } from '../bankCallback';
import type { ParsedRow } from '../import/presets/types';
import type { BankSyncStatus } from '../../shared/types';

/** The slice of EnableBankingClient this uses. */
export interface BankApi {
  banks(country: string): Promise<string[]>;
  startAuth(p: { bank: string; country: string; state: string; redirectUrl: string; validUntil: Date }):
    Promise<{ url: string; authorizationId: string }>;
  createSession(code: string): Promise<EbSession>;
  transactions(uid: string, dateFrom: string, dateTo: string): Promise<EbTransaction[]>;
  deleteSession(sessionId: string): Promise<void>;
}

export interface SyncDeps {
  secrets: Secrets;
  client(creds: Credentials): BankApi;
  /** Opens the bank's login page in the person's browser. */
  openUrl(url: string): Promise<void>;
  /** Waits for the bank's redirect (main/bankCallback.ts). */
  waitForCode(o: { state: string; signal: AbortSignal; onListening: () => void }): Promise<{ code: string }>;
  now(): Date;
}

export type { BankSyncStatus };

const CONSENT_DAYS = [90, 10]; // the second is tried when a bank refuses the first
const DAY = 86_400_000;

export const label = (a: EbAccount): string => {
  const tail = a.iban ? ` ••${a.iban.replace(/\s/g, '').slice(-4)}` : '';
  return `${a.name || 'Account'}${tail}`;
};

/** The dates a month's fetch covers: the whole month before (a month takes
 *  entries dated in it) to the month's end, but never later than today.
 *  'month' is "YYYY-MM". */
export function monthWindow(month: string, today: Date): { dateFrom: string; dateTo: string } {
  const [y, m] = month.split('-').map(Number);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const from = new Date(Date.UTC(y, m - 2, 1));
  const end = new Date(Date.UTC(y, m, 0));
  const t = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  return { dateFrom: iso(from), dateTo: iso(end < t ? end : t) };
}

/** Only Enable Banking's own https pages are opened in the browser. */
export function isEnableBankingUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'enablebanking.com' || u.hostname.endsWith('.enablebanking.com'));
  } catch {
    return false;
  }
}

export function createBankSync(deps: SyncDeps) {
  let running: AbortController | null = null;

  const saved = (): Saved => readSaved(deps.secrets);
  const need = (s: Saved): Credentials => {
    if (!s.credentials) throw new Error('Add your Enable Banking application id and key in Settings first.');
    return s.credentials;
  };

  function status(): BankSyncStatus {
    const encryptionAvailable = deps.secrets.crypto.isAvailable();
    const s = encryptionAvailable ? saved() : { credentials: null, session: null, links: {} } as Saved;
    const linked = new Map(Object.entries(s.links).map(([acct, uid]) => [uid, Number(acct)]));
    const until = s.session?.validUntil ?? null;
    return {
      encryptionAvailable,
      appId: s.credentials?.appId ?? null,
      redirectUrl: REDIRECT_URL,
      connected: !!s.session,
      expired: !!until && new Date(until).getTime() <= deps.now().getTime(),
      bank: s.session?.aspsp ?? null,
      validUntil: until,
      accounts: (s.session?.accounts ?? []).map((a) => ({
        uid: a.uid, label: label(a), currency: a.currency, linkedAccountId: linked.get(a.uid) ?? null,
      })),
    };
  }

  function saveCredentials(p: { appId: string; privateKeyPem: string }): BankSyncStatus {
    const appId = String(p.appId ?? '').trim();
    const pem = String(p.privateKeyPem ?? '').trim();
    if (!appId) throw new Error('Enter the application id from the Enable Banking control panel.');
    if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(pem)) {
      throw new Error('That is not a private key. Paste the whole .pem file Enable Banking downloaded for you.');
    }
    const creds = { appId, privateKeyPem: pem + '\n' };
    signJwt(creds); // throws a readable error when the key can't sign
    // A different application cannot continue the old one's session.
    const old = saved();
    const same = old.credentials?.appId === appId;
    writeSaved(deps.secrets, { credentials: creds, session: same ? old.session : null, links: same ? old.links : {} });
    return status();
  }

  async function banks(country: string): Promise<string[]> {
    const code = String(country ?? '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) throw new Error('Enter the country as two letters, like GB.');
    return deps.client(need(saved())).banks(code);
  }

  /** Logs in at the bank. Resolves once the session is saved. */
  async function connect(p: { bank: string; country: string }): Promise<BankSyncStatus> {
    if (running) throw new Error('A bank connection is already in progress.');
    const s = saved();
    const api = deps.client(need(s));
    const bank = String(p.bank ?? '').trim();
    const country = String(p.country ?? '').trim().toUpperCase();
    if (!bank || !/^[A-Z]{2}$/.test(country)) throw new Error('Choose your bank and its country.');

    const ac = new AbortController();
    running = ac;
    try {
      const state = newState();
      let ready!: () => void;
      const listening = new Promise<void>((resolve) => { ready = resolve; });
      const wait = deps.waitForCode({ state, signal: ac.signal, onListening: ready });
      const settled = wait.then(() => undefined, () => undefined); // handled here; awaited below
      await Promise.race([listening, settled]); // the listener is up, or has failed

      let auth: { url: string } | undefined;
      let last: unknown;
      for (const days of CONSENT_DAYS) {
        try {
          auth = await api.startAuth({
            bank, country, state, redirectUrl: REDIRECT_URL,
            validUntil: new Date(deps.now().getTime() + days * DAY),
          });
          break;
        } catch (e) {
          last = e;
          if (!(e instanceof EnableBankingError) || (e.status !== 400 && e.status !== 422)) break;
        }
      }
      if (!auth) { ac.abort(); throw last; }
      if (!isEnableBankingUrl(auth.url)) {
        ac.abort();
        throw new Error('Enable Banking sent an unexpected login address, so it was not opened.');
      }
      await deps.openUrl(auth.url);

      const { code } = await wait;

      const session = await api.createSession(code);
      writeSaved(deps.secrets, { ...s, session, links: {} });
      return status();
    } finally {
      running = null;
    }
  }

  function cancel(): void {
    running?.abort();
  }

  function link(uid: string, accountId: number | null): BankSyncStatus {
    const s = saved();
    if (!s.session?.accounts.some((a) => a.uid === uid)) throw new Error('That bank account is not in the connection.');
    const links = { ...s.links };
    for (const [acct, u] of Object.entries(links)) if (u === uid) delete links[acct];
    if (accountId !== null) links[String(accountId)] = uid; // an account has one bank account
    writeSaved(deps.secrets, { ...s, links });
    return status();
  }

  /** Ends the bank connection and forgets it. The key stays. */
  async function disconnect(): Promise<BankSyncStatus> {
    const s = saved();
    if (s.session && s.credentials) {
      try { await deps.client(s.credentials).deleteSession(s.session.sessionId); } catch { /* already gone */ }
    }
    writeSaved(deps.secrets, { ...s, session: null, links: {} });
    return status();
  }

  /** Forgets the key and the connection. */
  function forgetEverything(): BankSyncStatus {
    clearSaved(deps.secrets);
    return status();
  }

  /** The account's transactions for a month, as import rows. */
  async function fetchRows(accountId: number, month: string): Promise<ParsedRow[]> {
    const s = saved();
    const creds = need(s);
    const uid = s.links[String(accountId)];
    if (!s.session) throw new Error('Connect your bank in Settings first.');
    if (!uid) throw new Error('That account is not linked to a bank account yet. Link it in Settings.');
    if (s.session.validUntil && new Date(s.session.validUntil).getTime() <= deps.now().getTime()) {
      throw new Error('The bank connection has expired. Connect again in Settings.');
    }
    const { dateFrom, dateTo } = monthWindow(month, deps.now());
    return toParsedRows(await deps.client(creds).transactions(uid, dateFrom, dateTo));
  }

  return { status, saveCredentials, banks, connect, cancel, link, disconnect, forgetEverything, fetchRows };
}
