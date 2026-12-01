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

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const spoken = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

/** The dates a month's fetch covers. It ends on the month's last day, or
 *  today (the computer's local day) if that is sooner. It starts on the 1st
 *  of the month, or the end if that comes first, unless a start
 *  is chosen, which may reach back to the 1st of the month before (a month
 *  takes entries dated in it) and no later than the end. 'month' is
 *  "YYYY-MM", 'start' a "YYYY-MM-DD"; a start outside that range is refused. */
export function monthWindow(
  month: string, today: Date, start?: string | null
): { earliest: string; from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const earliest = iso(new Date(Date.UTC(y, m - 2, 1)));
  const end = new Date(Date.UTC(y, m, 0));
  // Today is the computer's own day, as the upload sheet's date input reads it.
  const t = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  const to = iso(end < t ? end : t);
  // A month not started yet (its 1st after today) starts on its end, today.
  const first = iso(new Date(Date.UTC(y, m - 1, 1)));
  if (start == null || start === '') return { earliest, from: first < to ? first : to, to };
  const s = String(start);
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!parts || iso(new Date(Date.UTC(+parts[1], +parts[2] - 1, +parts[3]))) !== s) {
    throw new Error('The start date is not a date, so nothing was fetched.');
  }
  if (s < earliest || s > to) {
    throw new Error(`Choose a start date from ${spoken(earliest)} to ${spoken(to)}; nothing was fetched.`);
  }
  return { earliest, from: s, to };
}

/** The longest name a bank account takes (the field's maxLength says the same). */
export const NAME_MAX = 60;

/** The names of the bank accounts still seen; the rest go with their account. */
const keepSeen = (names: Record<string, string> | undefined, seen: Set<string>): Record<string, string> =>
  Object.fromEntries(Object.entries(names ?? {}).filter(([k]) => seen.has(k)));

/** 's' with a new account list: links and names to accounts no longer seen go. */
const withAccounts = (s: Saved, accounts: BsAccount[]): Saved => {
  const seen = new Set(accounts.map((a) => a.key));
  const links = Object.fromEntries(Object.entries(s.links).filter(([, k]) => seen.has(k)));
  return { ...s, accounts, links, names: keepSeen(s.names, seen) };
};

export function createBankSync(deps: SyncDeps) {
  const saved = (): Saved => readSaved(deps.secrets);

  function status(): BankSyncStatus {
    const encryptionAvailable = deps.secrets.crypto.isAvailable();
    const s: Saved = encryptionAvailable ? saved() : { apiKey: null, accounts: [], links: {}, names: {} };
    const linked = new Map(Object.entries(s.links).map(([acct, key]) => [key, Number(acct)]));
    const names = s.names ?? {};
    return {
      encryptionAvailable,
      hasKey: !!s.apiKey,
      accounts: s.accounts.map((a) => ({
        key: a.key, label: names[a.key] || label(a), bankLabel: label(a),
        currency: a.currency, linkedAccountId: linked.get(a.key) ?? null,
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
    // Read after the await, not before: a rename or link made while BankSync
    // was being asked is in the file now and must not be written over.
    const old = saved();
    // Links and names survive a new key for the accounts it still sees.
    writeSaved(deps.secrets, { ...withAccounts(old, accounts), apiKey: key });
    return status();
  }

  /** Asks BankSync for the accounts again (a bank added or reconnected). */
  async function refresh(): Promise<BankSyncStatus> {
    const before = saved();
    if (!before.apiKey) throw new Error('Add your BankSync API key first.');
    const accounts = await deps.client(before.apiKey).accounts();
    // Merged onto the file as it is now (see saveKey). A key removed or
    // replaced meanwhile wins: this answer belongs to the old one.
    const s = saved();
    if (s.apiKey !== before.apiKey) {
      throw new Error('The key was removed or replaced while the list was refreshing, so the list was not changed.');
    }
    writeSaved(deps.secrets, withAccounts(s, accounts));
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

  /** Names a bank account in this app; an empty name goes back to
   *  BankSync's own label. */
  function rename(key: string, name: string): BankSyncStatus {
    const s = saved();
    if (!s.accounts.some((a) => a.key === key)) throw new Error('That bank account is no longer in BankSync. Refresh the list.');
    const names = { ...(s.names ?? {}) };
    const n = String(name ?? '').trim().slice(0, NAME_MAX).trim();
    if (n) names[key] = n; else delete names[key];
    writeSaved(deps.secrets, { ...s, names });
    return status();
  }

  /** Forgets the key, the accounts, the names and the links. */
  function forget(): BankSyncStatus {
    clearSaved(deps.secrets);
    return status();
  }

  /** The account's transactions for a month, as import rows, from 'start'
   *  (the 1st of the month when none is given) to the month's end. */
  async function fetchRows(accountId: number, month: string, start?: string | null): Promise<ParsedRow[]> {
    const s = saved();
    if (!s.apiKey) throw new Error('Add your BankSync API key in Settings first.');
    const key = s.links[String(accountId)];
    const acct = key ? s.accounts.find((a) => a.key === key) : undefined;
    if (!acct) throw new Error('That account is not linked to a bank account yet. Link it in Settings.');
    const { from, to } = monthWindow(month, deps.now(), start);
    return toParsedRows(await deps.client(s.apiKey).transactions(acct.bankId, acct.accountId, from, to));
  }

  return { status, saveKey, refresh, link, rename, forget, fetchRows };
}
