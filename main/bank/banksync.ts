/* ============================================================
   A small BankSync API client (https://banksync.io/developers).

   The person connects their bank in BankSync itself; this app only reads,
   with a workspace API key ("bsk_...", scope banks:read) sent as X-API-Key.
   Accounts hang off banks, so listing them is GET /banks, then
   GET /banks/{bank}/accounts for each. Transactions are
   GET /banks/{bank}/accounts/{account}/transactions?from=&to=, paged with
   meta.cursor while meta.hasMore.

   BankSync refreshes a UK bank about once a day and may answer from a cache
   up to six hours old, so a read never reaches the bank itself. The API
   allows about 10 requests a minute on the Standard plan.

   The network is injected so the tests never touch it.
   ============================================================ */
import type { BsTransaction } from './transactions';

export const API_BASE = 'https://api.banksync.io/v1';

export interface BsAccount {
  /** "bankId/accountId": what a link points at. */
  key: string;
  bankId: string;
  accountId: string;
  /** The bank's name, e.g. "Lloyds Bank". */
  bank: string;
  name: string;
  /** As BankSync gives it, already masked ("****1234"). */
  number: string | null;
  currency: string | null;
}

/** BankSync refused or failed. 'status' is the HTTP status (0: no answer). */
export class BankSyncError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'BankSyncError';
  }
}

function explain(status: number, apiMessage: string | undefined, retryAfter: string | null): string {
  switch (status) {
    case 401: return 'BankSync did not accept the API key. Check it, or make a new one in BankSync (Settings, Developers).';
    case 403: return 'The API key may not read banks. BankSync needs the Standard plan or above, and a key with the banks:read scope.';
    case 409: return 'BankSync needs you to reconnect this bank. Open BankSync, reconnect it, then try again.';
    case 429: return `BankSync is limiting requests. Try again${retryAfter ? ` in ${retryAfter} seconds` : ' in a minute'}.`;
    case 503: return 'BankSync needs you to renew the bank\'s consent. Open BankSync and reconfirm it.';
    default: return apiMessage ? `BankSync: ${apiMessage}` : `BankSync answered with an error (${status}).`;
  }
}

type Fetch = typeof fetch;

export class BankSyncClient {
  constructor(private readonly apiKey: string, private readonly fetchImpl: Fetch = fetch) {}

  private async get<T>(path: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${API_BASE}${path}`, { headers: { 'X-API-Key': this.apiKey } });
    } catch {
      throw new BankSyncError('Could not reach BankSync. Check your internet connection.', 0);
    }
    let json: any = null;
    try { json = await res.json(); } catch { /* empty or not JSON */ }
    if (!res.ok || json?.success === false) {
      const status = res.ok ? 500 : res.status;
      throw new BankSyncError(explain(status, json?.error, res.headers.get('retry-after')), status);
    }
    return json as T;
  }

  /** Every account of every connected bank. */
  async accounts(): Promise<BsAccount[]> {
    const banks = await this.get<{ data: any[] }>('/banks');
    const out: BsAccount[] = [];
    for (const b of banks.data ?? []) {
      const bankId = String(b.id);
      const bank = String(b.saltedgeProviderName || b.name || 'Bank');
      const accts = await this.get<{ data: any[] }>(`/banks/${encodeURIComponent(bankId)}/accounts`);
      for (const a of accts.data ?? []) {
        const accountId = String(a.id);
        out.push({
          key: `${bankId}/${accountId}`,
          bankId,
          accountId,
          bank,
          name: String(a.accountName || a.accountType || 'Account'),
          number: a.accountNumber ? String(a.accountNumber) : null,
          currency: a.currency ?? null,
        });
      }
    }
    return out;
  }

  /** An account's transactions from 'from' to 'to' (YYYY-MM-DD, inclusive),
   *  every page. */
  async transactions(bankId: string, accountId: string, from: string, to: string): Promise<BsTransaction[]> {
    const base = `/banks/${encodeURIComponent(bankId)}/accounts/${encodeURIComponent(accountId)}/transactions`;
    const all: BsTransaction[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({ from, to });
      if (cursor) q.set('cursor', cursor);
      const r: { data?: BsTransaction[]; meta?: { cursor?: string | null; hasMore?: boolean } } =
        await this.get(`${base}?${q}`);
      all.push(...(r.data ?? []));
      cursor = r.meta?.hasMore ? r.meta.cursor ?? null : null;
      if (!cursor) return all;
    }
    throw new BankSyncError('BankSync returned more pages of transactions than expected.', 0);
  }
}
