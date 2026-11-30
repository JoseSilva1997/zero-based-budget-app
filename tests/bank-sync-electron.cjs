/* ============================================================
   Guards the bank connection (main/bank/*): the signed requests, the API
   client's paging and errors, the mapping of bank transactions to import
   rows, the keychain store, the connect/link/fetch flow, and that fetched
   rows reach the review like a statement's.

   No network and no keychain: the API, the browser, the listener and the
   encryption are fakes. Invented names and amounts only.

   Requires a prior `npm run build`.
   Run with:  npx electron tests/bank-sync-electron.cjs
   ============================================================ */
const { app } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
const root = path.join(__dirname, '..');
const bank = (f) => require(path.join(root, 'build', 'main', 'bank', f));

let checks = 0;
function eq(a, b, msg) {
  checks++;
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg}: got ${ja}, want ${jb}`);
}
async function rejects(p, needle, msg) {
  try { await p; } catch (e) {
    checks++;
    if (!String(e.message).includes(needle)) throw new Error(`${msg}: refused with "${e.message}"`);
    return e;
  }
  throw new Error(`${msg}: expected a refusal`);
}
function throws(fn, needle, msg) {
  try { fn(); } catch (e) {
    checks++;
    if (!String(e.message).includes(needle)) throw new Error(`${msg}: refused with "${e.message}"`);
    return e;
  }
  throw new Error(`${msg}: expected a refusal`);
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const APP_ID = '11111111-2222-3333-4444-555555555555';
const creds = { appId: APP_ID, privateKeyPem: privateKey };

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

app.whenReady().then(async () => {
  try {
    const eb = bank('enableBanking.js');
    const { toParsedRows } = bank('transactions.js');
    const credsMod = bank('credentials.js');
    const syncMod = bank('sync.js');

    /* ---- the signed token ---- */
    {
      const now = Date.UTC(2026, 10, 30, 12, 0, 0);
      const jwt = eb.signJwt(creds, now);
      const [h, b, s] = jwt.split('.');
      eq(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'RS256', kid: APP_ID }, 'jwt header');
      const body = JSON.parse(Buffer.from(b, 'base64url'));
      eq([body.iss, body.aud, body.exp - body.iat], ['enablebanking.com', 'api.enablebanking.com', 3600], 'jwt claims');
      eq(body.iat, Math.floor(now / 1000), 'jwt iat is now');
      eq(/^[A-Za-z0-9_-]+$/.test(jwt.replace(/\./g, '')), true, 'jwt is base64url without padding');
      eq(crypto.createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(s, 'base64url')), true,
        'jwt signature verifies with the public key');
      throws(() => eb.signJwt({ appId: APP_ID, privateKeyPem: 'nonsense' }), 'private key could not be used', 'a bad key is explained');
    }

    /* ---- the client ---- */
    {
      const calls = [];
      const pages = [
        { transactions: [{ a: 1 }, { a: 2 }], continuation_key: 'k1' },
        { transactions: [{ a: 3 }], continuation_key: null },
      ];
      const client = new eb.EnableBankingClient(creds, async (url, init) => {
        calls.push({ url, init });
        if (url.includes('/aspsps')) return json(200, { aspsps: [{ name: 'Zeta Bank' }, { name: 'Alpha Bank' }] });
        if (url.endsWith('/auth')) return json(200, { url: 'https://auth.enablebanking.com/ais/start?x=1', authorization_id: 'au1' });
        if (url.endsWith('/sessions')) return json(200, {
          session_id: 's1', aspsp: { name: 'Alpha Bank', country: 'GB' }, access: { valid_until: '2027-02-01T00:00:00Z' },
          accounts: [{ uid: 'u1', name: 'Current', account_id: { iban: 'GB00TEST00001234' }, currency: 'GBP' }],
        });
        if (url.includes('/transactions')) return json(200, pages.shift());
        return json(200, { message: 'OK' });
      }, () => Date.UTC(2026, 10, 30));

      eq(await client.banks('gb'), ['Alpha Bank', 'Zeta Bank'], 'banks are sorted');
      eq(calls[0].url, 'https://api.enablebanking.com/aspsps?country=GB', 'banks url');
      eq(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(calls[0].init.headers.Authorization), true, 'requests carry the JWT');

      const auth = await client.startAuth({ bank: 'Alpha Bank', country: 'gb', state: 'st', redirectUrl: 'https://x.example/cb/', validUntil: new Date('2027-01-01T00:00:00Z') });
      eq(auth.url, 'https://auth.enablebanking.com/ais/start?x=1', 'auth url');
      eq(JSON.parse(calls[1].init.body), {
        access: { valid_until: '2027-01-01T00:00:00.000Z' }, aspsp: { name: 'Alpha Bank', country: 'GB' },
        state: 'st', redirect_url: 'https://x.example/cb/', psu_type: 'personal',
      }, 'auth body');

      const session = await client.createSession('thecode');
      eq(JSON.parse(calls[2].init.body), { code: 'thecode' }, 'session body');
      eq(session.accounts, [{ uid: 'u1', name: 'Current', iban: 'GB00TEST00001234', currency: 'GBP' }], 'session accounts');

      const txs = await client.transactions('u1', '2026-10-01', '2026-11-30');
      eq(txs.length, 3, 'every page is read');
      eq(calls[3].url, 'https://api.enablebanking.com/accounts/u1/transactions?date_from=2026-10-01&date_to=2026-11-30', 'first page url');
      eq(calls[4].url.endsWith('&continuation_key=k1'), true, 'the continuation key is followed');

      const bad = (status, body) => new eb.EnableBankingClient(creds, async () => json(status, body));
      await rejects(bad(401, { message: 'x' }).banks('GB'), 'did not accept the application id', '401 is explained');
      await rejects(bad(429, {}).banks('GB'), 'limiting requests', '429 is explained');
      await rejects(bad(404, { error: 'SESSION_NOT_FOUND' }).transactions('u', 'a', 'b'), 'Connect again', 'an ended session is explained');
      await rejects(new eb.EnableBankingClient(creds, async () => { throw new TypeError('fetch failed'); }).banks('GB'),
        'Check your internet connection', 'no network is explained');
    }

    /* ---- the mapping ---- */
    {
      const rows = toParsedRows([
        { entry_reference: 'e1', transaction_amount: { amount: '8.74', currency: 'GBP' }, credit_debit_indicator: 'DBIT', status: 'BOOK',
          booking_date: '2026-11-03', transaction_date: '2026-11-02', creditor: { name: 'CORNER CAFE 4412' }, debtor: { name: 'Sam Example' },
          remittance_information: ['Card payment'], bank_transaction_code: { description: 'Card' }, merchant_category_code: '5812' },
        { entry_reference: 'e2', transaction_amount: { amount: '1200.00' }, credit_debit_indicator: 'CRDT', status: 'BOOK',
          booking_date: '2026-11-25', debtor: { name: 'Example Employer Ltd' }, creditor: { name: 'Sam Example' } },
        { entry_reference: 'e3', transaction_amount: { amount: '5.00' }, credit_debit_indicator: 'DBIT', status: 'PDNG', booking_date: '2026-11-29', creditor: { name: 'Pending Shop' } },
        { entry_reference: 'e4', transaction_amount: { amount: '5.00' }, credit_debit_indicator: 'DBIT', status: 'CNCL', booking_date: '2026-11-29', creditor: { name: 'Cancelled' } },
        { entry_reference: 'e5', transaction_amount: { amount: 'abc' }, credit_debit_indicator: 'XXXX', status: 'BOOK', creditor: { name: 'Broken' } },
        { entry_reference: 'e6', transaction_amount: { amount: '2.50' }, credit_debit_indicator: 'DBIT', status: 'BOOK', value_date: '2026-11-10', remittance_information: ['Bus ticket'] },
      ]);
      eq(rows.length, 5, 'cancelled transactions are dropped');
      eq([rows[0].amountCents, rows[0].direction, rows[0].spentOn, rows[0].postedOn], [874, 'debit', '2026-11-02', '2026-11-03'],
        'money out: pence, direction, spent on the transaction date');
      eq([rows[0].descriptorClean, rows[0].features], ['CORNER CAFE', { type: 'Card', mcc: '5812' }], 'the creditor names a debit, store number cleaned');
      eq(rows[0].descriptorRaw, 'CORNER CAFE 4412 Card payment', 'raw keeps the name and the remittance');
      eq([rows[1].amountCents, rows[1].direction, rows[1].descriptorClean], [120000, 'credit', 'Example Employer Ltd'], 'the debtor names a credit');
      eq([rows[2].notCompleted, rows[2].spentOn], [true, '2026-11-29'], 'pending is marked, dated by booking');
      eq(rows[3].parseError !== undefined && rows[3].amountCents === null, true, 'an unreadable row is kept with its reason');
      eq([rows[4].descriptorClean, rows[4].spentOn], ['Bus ticket', '2026-11-10'], 'remittance names it when no party does; value date is the fallback');
      eq(Object.keys(rows[0].raw).sort(), ['booked', 'id', 'source', 'status'], 'raw keeps no account details');
    }

    /* ---- the keychain store ---- */
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-bank-test-'));
    const fakeCrypto = (available = true) => ({
      isAvailable: () => available,
      encrypt: (s) => Buffer.from(Buffer.from(s).toString('base64').split('').reverse().join('')),
      decrypt: (b) => Buffer.from(b.toString().split('').reverse().join(''), 'base64').toString(),
    });
    {
      const secrets = { file: credsMod.secretsFile(dir), crypto: fakeCrypto() };
      eq(credsMod.readSaved(secrets), { credentials: null, session: null, links: {} }, 'nothing saved yet');
      credsMod.writeSaved(secrets, { credentials: creds, session: null, links: { 1: 'u1' } });
      const onDisk = fs.readFileSync(secrets.file, 'latin1');
      eq(onDisk.includes('PRIVATE KEY') || onDisk.includes(APP_ID), false, 'the key is not on disk in the clear');
      eq(credsMod.readSaved(secrets).credentials, creds, 'it reads back');
      throws(() => credsMod.writeSaved({ ...secrets, crypto: fakeCrypto(false) }, { credentials: creds, session: null, links: {} }),
        'no keychain', 'nothing is written without a keychain');
      credsMod.clearSaved(secrets);
      eq(fs.existsSync(secrets.file), false, 'forgetting removes the file');
    }

    /* ---- the flow ---- */
    {
      const secrets = { file: path.join(dir, 'flow.bin'), crypto: fakeCrypto() };
      const opened = [];
      let waitOpts = null;
      let authBehaviour = 'ok';
      const authCalls = [];
      const api = {
        banks: async () => ['Alpha Bank'],
        startAuth: async (p) => {
          authCalls.push(p);
          if (authBehaviour === 'reject-long' && authCalls.length === 1) throw new eb.EnableBankingError('too long', 422);
          return { url: authBehaviour === 'evil' ? 'https://evil.example/login' : 'https://auth.enablebanking.com/ais/start?id=1', authorizationId: 'a' };
        },
        createSession: async (code) => ({
          sessionId: 'sess-' + code, aspsp: { name: 'Alpha Bank', country: 'GB' }, validUntil: '2027-02-01T00:00:00Z',
          accounts: [{ uid: 'u1', name: 'Current', iban: 'GB00TEST00001234', currency: 'GBP' }, { uid: 'u2', name: 'Savings', iban: null, currency: 'GBP' }],
        }),
        transactions: async (uid, from, to) => { api.last = { uid, from, to }; return [
          { entry_reference: 'x1', transaction_amount: { amount: '3.20' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-05', creditor: { name: 'Bakery' } }]; },
        deleted: [],
        deleteSession: async (id) => { api.deleted.push(id); },
      };
      let clock = new Date('2026-11-30T10:00:00Z');
      const sync = syncMod.createBankSync({
        secrets,
        client: () => api,
        openUrl: async (u) => { opened.push(u); },
        waitForCode: (o) => { waitOpts = o; o.onListening(); return Promise.resolve({ code: 'abc' }); },
        now: () => clock,
      });

      let st = sync.status();
      eq([st.appId, st.connected, st.encryptionAvailable, st.redirectUrl],
        [null, false, true, 'https://josesilva1997.github.io/zero-based-budget-app/callback/'], 'fresh status shows the redirect to register');
      throws(() => sync.saveCredentials({ appId: '', privateKeyPem: privateKey }), 'application id', 'an empty id is refused');
      throws(() => sync.saveCredentials({ appId: APP_ID, privateKeyPem: 'hello' }), 'not a private key', 'a non-key is refused');
      await rejects(sync.connect({ bank: 'Alpha Bank', country: 'GB' }), 'application id and key in Settings', 'connect needs a key first');
      st = sync.saveCredentials({ appId: APP_ID, privateKeyPem: privateKey });
      eq([st.appId, JSON.stringify(st).includes('PRIVATE KEY')], [APP_ID, false], 'the key never appears in the status');

      await rejects(sync.banks('Britain'), 'two letters', 'a country is two letters');
      eq(await sync.banks('gb'), ['Alpha Bank'], 'banks come through');

      st = await sync.connect({ bank: 'Alpha Bank', country: 'gb' });
      eq(opened, ['https://auth.enablebanking.com/ais/start?id=1'], 'the bank login is opened');
      eq(authCalls[0].redirectUrl, 'https://josesilva1997.github.io/zero-based-budget-app/callback/', 'the registered redirect is used');
      eq(typeof authCalls[0].state === 'string' && authCalls[0].state === waitOpts.state, true, 'the listener waits for the same state');
      eq(Math.round((authCalls[0].validUntil - clock) / 86400000), 90, 'consent is asked for 90 days');
      eq([st.connected, st.bank.name, st.accounts.map((a) => a.label)], [true, 'Alpha Bank', ['Current ••1234', 'Savings']], 'connected, accounts listed');

      authCalls.length = 0; authBehaviour = 'reject-long';
      await sync.connect({ bank: 'Alpha Bank', country: 'GB' });
      eq(authCalls.map((c) => Math.round((c.validUntil - clock) / 86400000)), [90, 10], 'a bank refusing 90 days is asked for 10');

      authBehaviour = 'evil';
      opened.length = 0;
      await rejects(sync.connect({ bank: 'Alpha Bank', country: 'GB' }), 'unexpected login address', 'a foreign login url is not opened');
      eq(opened, [], 'nothing was opened');
      authBehaviour = 'ok';
      await sync.connect({ bank: 'Alpha Bank', country: 'GB' });

      await rejects(sync.fetchRows(7, '2026-11'), 'not linked', 'an unlinked account is refused');
      throws(() => sync.link('nope', 7), 'not in the connection', 'an unknown bank account is refused');
      st = sync.link('u1', 7);
      eq(st.accounts.map((a) => a.linkedAccountId), [7, null], 'linked');
      st = sync.link('u2', 7);
      eq(st.accounts.map((a) => a.linkedAccountId), [null, 7], 'an account has one bank account');
      sync.link('u1', 7);

      const rows = await sync.fetchRows(7, '2026-11');
      eq(api.last, { uid: 'u1', from: '2026-10-01', to: '2026-11-30' }, 'a month fetches the month before and itself');
      eq([rows.length, rows[0].descriptorClean, rows[0].amountCents], [1, 'Bakery', 320], 'rows come back mapped');
      clock = new Date('2026-11-12T10:00:00Z');
      await sync.fetchRows(7, '2026-11');
      eq(api.last.to, '2026-11-12', 'never later than today');
      clock = new Date('2027-03-01T10:00:00Z');
      await rejects(sync.fetchRows(7, '2026-11'), 'expired', 'an expired connection is refused');
      eq(sync.status().expired, true, 'status says expired');
      clock = new Date('2026-11-30T10:00:00Z');

      eq(syncMod.monthWindow('2026-01', new Date('2026-06-01T00:00:00Z')), { dateFrom: '2025-12-01', dateTo: '2026-01-31' }, 'January reaches back to December');
      eq(syncMod.isEnableBankingUrl('https://auth.enablebanking.com/x'), true, 'enablebanking url');
      eq(['http://auth.enablebanking.com/x', 'https://enablebanking.com.evil.example/', 'file:///etc/passwd', 'nonsense'].map(syncMod.isEnableBankingUrl),
        [false, false, false, false], 'other urls are refused');

      st = await sync.disconnect();
      eq([st.connected, api.deleted.length > 0, st.appId], [false, true, APP_ID], 'disconnect closes the session and keeps the key');
      st = sync.forgetEverything();
      eq([st.appId, st.connected], [null, false], 'forget removes the key');

      // A failing listener ends the connect with its reason.
      const failing = syncMod.createBankSync({
        secrets, client: () => api, openUrl: async () => {}, now: () => clock,
        waitForCode: () => Promise.reject(new Error('Port 53682 is in use')),
      });
      failing.saveCredentials({ appId: APP_ID, privateKeyPem: privateKey });
      await rejects(failing.connect({ bank: 'Alpha Bank', country: 'GB' }), 'Port 53682 is in use', 'a listener failure is shown');
    }

    /* ---- fetched rows reach the review ---- */
    {
      const Database = require('better-sqlite3');
      const { runMigrations } = require(path.join(root, 'build', 'database', 'migrations.js'));
      const db = new Database(':memory:');
      db.pragma('foreign_keys = ON');
      db.exec(fs.readFileSync(path.join(root, 'database', 'schema.sql'), 'utf8'));
      db.exec(fs.readFileSync(path.join(root, 'database', 'triggers.sql'), 'utf8'));
      db.pragma('user_version = 1');
      runMigrations(db);
      const repo = (n) => require(path.join(root, 'build', 'database', 'repositories', n));
      const month = repo('months.js').insertMonth(db, '2026-11');
      const acct = repo('accounts.js').insertAccount(db, { name: 'Joint', kind: 'joint', owner_member_id: null, sort_order: 0, color: null });
      const rows = toParsedRows([
        { entry_reference: 'x1', transaction_amount: { amount: '3.20' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-05', creditor: { name: 'Bakery' } },
        { entry_reference: 'x2', transaction_amount: { amount: '3.20' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-05', creditor: { name: 'Bakery' } },
      ]);
      const imports = repo('imports.js');
      const added = imports.addSyncedRows(db, { monthId: month, accountId: acct, filename: 'Bank, 2026-11', rows });
      eq([added.rowCount, added.filename], [2, 'Bank, 2026-11'], 'rows are added as a file');
      const review = imports.getReview(db, month);
      const mine = review.accounts.find((a) => a.account.id === acct);
      eq([mine.files.length, mine.rows.length, mine.rows[0].name], [1, 2, 'Bakery'], 'the review shows them, an account with no bank included');
      eq(new Set(mine.rows.map((r) => r.fingerprint ?? r.id)).size, 2, 'two identical purchases stay two rows');
      let again = null;
      try { imports.addSyncedRows(db, { monthId: month, accountId: acct, filename: 'x', rows }); } catch (e) { again = e.message; }
      eq(again, 'Those transactions are already in this upload.', 'fetching the same transactions twice is refused');
      let empty = null;
      try { imports.addSyncedRows(db, { monthId: month, accountId: acct, filename: 'x', rows: [] }); } catch (e) { empty = e.message; }
      eq(empty, 'The bank has no transactions for that period.', 'an empty fetch is said so');
      db.close();
    }

    console.log(`BANK_SYNC_OK ${checks} assertions`);
    app.exit(0);
  } catch (err) {
    console.error('BANK_SYNC_FAILED\n', err);
    app.exit(1);
  }
});
