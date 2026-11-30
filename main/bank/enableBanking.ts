/* ============================================================
   A small Enable Banking API client (https://enablebanking.com/docs/api/).

   Every request carries a short-lived RS256 JWT signed with the application's
   private key: header { typ: JWT, alg: RS256, kid: <application id> }, claims
   { iss: enablebanking.com, aud: api.enablebanking.com, iat, exp }, sent as
   "Authorization: Bearer". The API allows a lifetime of up to 24 hours; this
   uses one hour.

   Only the calls the app needs: banks of a country, start an authorisation,
   turn the redirect's code into a session, read an account's transactions
   (every page), delete the session. The network is injected so the tests
   never touch it.
   ============================================================ */
import { createSign } from 'crypto';
import type { EbTransaction } from './transactions';

export const API_BASE = 'https://api.enablebanking.com';
const JWT_LIFETIME_SECONDS = 3600;

export interface Credentials {
  /** The application id shown in the Enable Banking control panel. */
  appId: string;
  /** The application's private key, PEM. */
  privateKeyPem: string;
}

export interface EbAccount {
  uid: string;
  name: string | null;
  iban: string | null;
  currency: string | null;
}

export interface EbSession {
  sessionId: string;
  aspsp: { name: string; country: string };
  validUntil: string | null;
  accounts: EbAccount[];
}

/** The API refused or failed. 'status' is the HTTP status (0: no answer);
 *  message is fit to show. */
export class EnableBankingError extends Error {
  constructor(message: string, readonly status: number, readonly apiError?: string) {
    super(message);
    this.name = 'EnableBankingError';
  }
}

const b64url = (v: Buffer | string): string => Buffer.from(v).toString('base64url');

/** The signed token for one request. */
export function signJwt(creds: Credentials, nowMs: number = Date.now()): string {
  const iat = Math.floor(nowMs / 1000);
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: creds.appId }));
  const body = b64url(JSON.stringify({
    iss: 'enablebanking.com',
    aud: 'api.enablebanking.com',
    iat,
    exp: iat + JWT_LIFETIME_SECONDS,
  }));
  let signature: Buffer;
  try {
    signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(creds.privateKeyPem);
  } catch {
    throw new EnableBankingError(
      'That private key could not be used. Paste the whole PEM file Enable Banking gave you, including the BEGIN and END lines.', 0);
  }
  return `${header}.${body}.${b64url(signature)}`;
}

type Fetch = typeof fetch;

function explain(status: number, apiError: string | undefined, message: string | undefined): string {
  if (status === 401 || status === 403) {
    return 'Enable Banking did not accept the application id and key. Check them in Settings, and that the application is activated.';
  }
  if (status === 429) return 'The bank or Enable Banking is limiting requests. Try again later.';
  if (status === 404 && apiError === 'SESSION_NOT_FOUND') return 'The bank connection has ended. Connect again.';
  return message ? `Enable Banking: ${message}` : `Enable Banking answered with an error (${status}).`;
}

export class EnableBankingClient {
  constructor(
    private readonly creds: Credentials,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${API_BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${signJwt(this.creds, this.now())}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      if (err instanceof EnableBankingError) throw err;
      throw new EnableBankingError('Could not reach Enable Banking. Check your internet connection.', 0);
    }
    let json: any = null;
    try { json = await res.json(); } catch { /* an empty or non-JSON body */ }
    if (!res.ok) {
      throw new EnableBankingError(explain(res.status, json?.error, json?.message), res.status, json?.error);
    }
    return json as T;
  }

  /** The banks Enable Banking reaches in a country (two letters). */
  async banks(country: string): Promise<string[]> {
    const r = await this.call<{ aspsps?: Array<{ name: string }> }>(
      'GET', `/aspsps?country=${encodeURIComponent(country.toUpperCase())}`);
    return (r.aspsps ?? []).map((a) => a.name).sort((a, b) => a.localeCompare(b));
  }

  /** Starts a login. Send the person to 'url'; the bank returns them to
   *  'redirectUrl' with ?code= and the same 'state'. */
  async startAuth(p: {
    bank: string; country: string; state: string; redirectUrl: string; validUntil: Date;
  }): Promise<{ url: string; authorizationId: string }> {
    const r = await this.call<{ url: string; authorization_id: string }>('POST', '/auth', {
      access: { valid_until: p.validUntil.toISOString() },
      aspsp: { name: p.bank, country: p.country.toUpperCase() },
      state: p.state,
      redirect_url: p.redirectUrl,
      psu_type: 'personal',
    });
    return { url: r.url, authorizationId: r.authorization_id };
  }

  /** Turns the redirect's code into a session with its accounts. */
  async createSession(code: string): Promise<EbSession> {
    const r = await this.call<any>('POST', '/sessions', { code });
    return {
      sessionId: String(r.session_id),
      aspsp: { name: String(r.aspsp?.name ?? ''), country: String(r.aspsp?.country ?? '') },
      validUntil: r.access?.valid_until ?? null,
      accounts: (r.accounts ?? []).map((a: any): EbAccount => ({
        uid: String(a.uid),
        name: a.name ?? a.details ?? null,
        iban: a.account_id?.iban ?? null,
        currency: a.currency ?? null,
      })),
    };
  }

  /** Every booked-or-pending transaction of an account from 'dateFrom' to
   *  'dateTo' (YYYY-MM-DD, inclusive), following the continuation key. */
  async transactions(uid: string, dateFrom: string, dateTo: string): Promise<EbTransaction[]> {
    const all: EbTransaction[] = [];
    let key: string | null = null;
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({ date_from: dateFrom, date_to: dateTo });
      if (key) q.set('continuation_key', key);
      const r: { transactions?: EbTransaction[]; continuation_key?: string | null } =
        await this.call('GET', `/accounts/${encodeURIComponent(uid)}/transactions?${q}`);
      all.push(...(r.transactions ?? []));
      key = r.continuation_key ?? null;
      if (!key) return all;
    }
    throw new EnableBankingError('The bank returned more pages of transactions than expected. Narrow the dates.', 0);
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.call('DELETE', `/sessions/${encodeURIComponent(sessionId)}`);
  }
}
