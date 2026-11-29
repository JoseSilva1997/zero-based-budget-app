/* ============================================================
   Bank connection: the loopback listener that catches the bank login's result.

   Enable Banking only redirects to an https URL, and a desktop app has no
   domain. So the registered redirect is a static page on GitHub Pages
   (site/callback/index.html) which forwards the browser, query string and
   all, to http://localhost:53682/callback. This module is what answers there.

   One run = one login. waitForBankCallback listens on 127.0.0.1 only, takes
   the first request that carries the expected `state`, answers it with a
   "you can close this tab" page, and shuts the listener down.

   What it refuses, and why:
   - any `state` but the one the app generated: another program or web page
     could be pushing a code of its own at the port. Those requests get a 400
     and the wait goes on, so a stray request cannot cancel a real login;
   - a Host header that is not the loopback address: a page on the web must
     not reach the listener by rebinding a domain to 127.0.0.1;
   - anything but GET /callback.
   Keep LOOPBACK_PORT in step with site/callback/index.html and with the
   redirect URL registered at Enable Banking.
   ============================================================ */
import * as http from 'http';
import * as crypto from 'crypto';
import type { AddressInfo } from 'net';

export const LOOPBACK_PORT = 53682;
export const CALLBACK_PATH = '/callback';
/** What is registered at Enable Banking: the page that forwards to the loopback. */
export const REDIRECT_URL = 'https://josesilva1997.github.io/zero-based-budget-app/callback/';

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export class BankCallbackError extends Error {
  constructor(
    readonly reason: 'denied' | 'timeout' | 'cancelled' | 'port-in-use' | 'listen-failed' | 'no-code',
    message: string,
    /** The bank's own `error` value, for reason 'denied'. */
    readonly bankError?: string,
  ) {
    super(message);
    this.name = 'BankCallbackError';
  }
}

/** A fresh, unguessable `state` for one login. */
export function newState(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function page(title: string, line: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>`
    + '<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1rem}</style></head>'
    + `<body><h1>${title}</h1><p>${line}</p></body></html>`;
}

function send(res: http.ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    Connection: 'close',
  });
  res.end(html);
}

export interface WaitOptions {
  /** The `state` this login was started with. */
  state: string;
  /** Defaults to LOOPBACK_PORT. 0 picks a free port (tests). */
  port?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Called once the listener is up, with the port it is on. */
  onListening?: (port: number) => void;
}

/** Waits for the bank's redirect. Resolves with the authorisation `code`.
 *  Rejects with a BankCallbackError: the user said no at the bank ('denied'),
 *  nothing came in time ('timeout'), the caller aborted ('cancelled'), or the
 *  port could not be taken ('port-in-use', 'listen-failed'). */
export function waitForBankCallback(opts: WaitOptions): Promise<{ code: string }> {
  const wantPort = opts.port ?? LOOPBACK_PORT;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const server = http.createServer((req, res) => {
      const port = (server.address() as AddressInfo).port;
      const host = (req.headers.host || '').toLowerCase();
      if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) {
        return send(res, 400, page('Not here', 'This address is only for House Budget.'));
      }
      const url = new URL(req.url || '/', `http://${host}`);
      if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH) {
        return send(res, 404, page('Not found', 'Nothing here.'));
      }
      const got = url.searchParams.get('state');
      if (!got || !sameState(got, opts.state)) {
        return send(res, 400, page('Not recognised',
          'This login was not started by House Budget, or it has already finished. Start the connection again from the app.'));
      }
      if (settled) {
        return send(res, 400, page('Already finished', 'This login has already been handled.'));
      }

      const bankError = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      if (bankError) {
        send(res, 200, page('Not connected', 'The bank connection was cancelled. You can close this tab and go back to House Budget.'));
        return finish(() => reject(new BankCallbackError('denied',
          `The bank did not grant access (${bankError}).`, bankError)));
      }
      if (!code) {
        send(res, 400, page('Not connected', 'The bank sent nothing to connect with. Start the connection again from the app.'));
        return finish(() => reject(new BankCallbackError('no-code', 'The bank redirect had no authorisation code.')));
      }
      send(res, 200, page('Connected', 'You can close this tab and go back to House Budget.'));
      finish(() => resolve({ code }));
    });

    function finish(settle: () => void): void {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      // Let the answer to the browser go out, then drop every connection.
      server.close();
      setImmediate(() => server.closeAllConnections());
      settle();
    }

    function onAbort(): void {
      finish(() => reject(new BankCallbackError('cancelled', 'The bank connection was cancelled.')));
    }

    server.on('error', (err: NodeJS.ErrnoException) => {
      finish(() => reject(err.code === 'EADDRINUSE'
        ? new BankCallbackError('port-in-use',
            `Port ${wantPort} is in use, so House Budget cannot receive the bank's answer. Close the other program, or another bank connection in progress, and try again.`)
        : new BankCallbackError('listen-failed', `Could not listen for the bank's answer: ${err.message}`)));
    });

    if (opts.signal?.aborted) {
      return onAbort();
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    server.listen(wantPort, '127.0.0.1', () => {
      timer = setTimeout(() => finish(() => reject(new BankCallbackError('timeout',
        'The bank did not answer in time. Start the connection again.'))), timeoutMs);
      opts.onListening?.((server.address() as AddressInfo).port);
    });
  });
}
