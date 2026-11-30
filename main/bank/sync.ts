/* ============================================================
   The bank connection, end to end: keep the BankSync API key, list the
   accounts it can read, remember which of your accounts each one fetches
   into, and fetch a month's transactions as import rows.

   The keychain file, the API and the clock are passed in, so
   main/ipc/bankSync.ts wires the real ones and tests/bank-sync-electron.cjs
   wires fakes.
   ============================================================ */
import { clearSaved, readSaved, writeSaved, type Saved, type Secrets } from './credentials';
import type { BsAccount } from './banksync';
import { toParsedRows, type BsTransaction } from './transactions';
import type { ParsedRow } from '../import/presets/types';
import type { BankSyncStatus } from '../../shared/types';

export type { BankSyncStatus };

/** The slice of BankSyncClient this uses. */
export interface BankApi {
  accounts(): Promise<BsAccount[]>;
  transactions(bankId: string, accountId: string, from: string, to: string): Promise<BsTransaction[]>;
}

export interface SyncDeps {
  secrets: Secrets;
  client(apiKey: string): BankApi;
  now(): Date;
}

export const label = (a: BsAccount): string => {
  const tail = a.number ? ` ••${a.number.replace(/[^0-9A-Za-z]/g, '').slice(-4)}` : '';
  return `${a.bank} ${a.name}${tail}`;
};

/** The dates a month's fetch covers: the whole month before (a month takes
 *  entries dated in it) to the month's end, but never later than today.
 *  'month' is "YYYY-MM". */
export function monthWindow(month: string, today: Date): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const from = new Date(Date.UTC(y, m - 2, 1));
  const end = new Date(Date.UTC(y, m, 0));
  const t = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  return { from: iso(from), to: iso(end < t ? end : t) };
}

export function createBankSync(deps: SyncDeps) {
  const saved = (): Saved => readSaved(deps.secrets);

  function status(): BankSyncStatus {
    const encryptionAvailable = deps.secrets.crypto.isAvailable();
    const s: Saved = encryptionAvailable ? saved() : { apiKey: null, accounts: [], links: {} };
    const linked = new Map(Object.entries(s.links).map(([acct, key]) => [key, Number(acct)]));
    return {
      encryptionAvailable,
      hasKey: !!s.apiKey,
      accounts: s.accounts.map((a) => ({
        key: a.key, label: label(a), currency: a.currency, linkedAccountId: linked.get(a.key) ?? null,
      })),
    };
  }

  /** Checks the key by listing its accounts, then keeps both. */
  async function saveKey(apiKey: string): Promise<BankSyncStatus> {
    const key = String(apiKey ?? '').trim();
    if (!/^bsk_[A-Za-z0-9_-]{20,}$/.test(key)) {
      throw new Error('That is not a BankSync API key. It starts with bsk_; make one in BankSync under Settings, Developers.');
    }
    if (!deps.secrets.crypto.isAvailable()) {
      throw new Error('This computer has no keychain to keep the key in, so it was not saved.');
    }
    const accounts = await deps.client(key).accounts();
    const old = saved();
    // Links survive a new key for the accounts it still sees.
    const seen = new Set(accounts.map((a) => a.key));
    const links = Object.fromEntries(Object.entries(old.links).filter(([, k]) => seen.has(k)));
    writeSaved(deps.secrets, { apiKey: key, accounts, links });
    return status();
  }

  /** Asks BankSync for the accounts again (a bank added or reconnected). */
  async function refresh(): Promise<BankSyncStatus> {
    const s = saved();
    if (!s.apiKey) throw new Error('Add your BankSync API key first.');
    const accounts = await deps.client(s.apiKey).accounts();
    const seen = new Set(accounts.map((a) => a.key));
    const links = Object.fromEntries(Object.entries(s.links).filter(([, k]) => seen.has(k)));
    writeSaved(deps.secrets, { ...s, accounts, links });
    return status();
  }

  function link(key: string, accountId: number | null): BankSyncStatus {
    const s = saved();
    if (!s.accounts.some((a) => a.key === key)) throw new Error('That bank account is no longer in BankSync. Refresh the list.');
    const links = { ...s.links };
    for (const [acct, k] of Object.entries(links)) if (k === key) delete links[acct];
    if (accountId !== null) links[String(accountId)] = key; // one bank account per account
    writeSaved(deps.secrets, { ...s, links });
    return status();
  }

  /** Forgets the key, the accounts and the links. */
  function forget(): BankSyncStatus {
    clearSaved(deps.secrets);
    return status();
  }

  /** The account's transactions for a month, as import rows. */
  async function fetchRows(accountId: number, month: string): Promise<ParsedRow[]> {
    const s = saved();
    if (!s.apiKey) throw new Error('Add your BankSync API key in Settings first.');
    const key = s.links[String(accountId)];
    const acct = key ? s.accounts.find((a) => a.key === key) : undefined;
    if (!acct) throw new Error('That account is not linked to a bank account yet. Link it in Settings.');
    const { from, to } = monthWindow(month, deps.now());
    return toParsedRows(await deps.client(s.apiKey).transactions(acct.bankId, acct.accountId, from, to));
  }

  return { status, saveKey, refresh, link, forget, fetchRows };
}
