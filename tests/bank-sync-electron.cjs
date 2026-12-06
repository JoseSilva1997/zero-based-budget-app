/* ============================================================
   Guards the bank connection through BankSync (main/bank/*): the API
   client's requests, paging and errors, the mapping of transactions to import
   rows, the keychain store, the key/link/fetch flow, and that fetched rows
   reach the review like a statement's.

   No network and no keychain: fakes only, shaped like a real BankSync
   response, with invented names, numbers and amounts.

   Requires a prior `npm run build`.
   Run with:  npx electron tests/bank-sync-electron.cjs
   ============================================================ */
const { app } = require('electron');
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

const KEY = 'bsk_' + 'a'.repeat(44);
const res = (status, body, headers = {}) => ({
  ok: status < 400, status, json: async () => body,
  headers: { get: (h) => headers[h.toLowerCase()] ?? null },
});
// A transaction as BankSync sends it (invented values).
const tx = (o) => ({
  id: 'tx-' + Math.random().toString(36).slice(2), date: '2026-11-05', description: 'CORNER CAFE 4412 CD 1234',
  creditAmount: 0, debitAmount: 3.2, category: 'Food', providerCategory: 'cafes', type: 'transaction', reference: '',
  bank: 'Example Bank', account: 'Everyday', accountName: 'Everyday', accountNumber: '****1234', accountType: 'checking',
  accountId: 'a1', bankId: 'b1', currency: 'GBP', amount: -3.2, pending: false, merchantName: 'Corner Cafe', ...o,
});

app.whenReady().then(async () => {
  try {
    const bs = bank('banksync.js');
    const { toParsedRows } = bank('transactions.js');
    const creds = bank('credentials.js');
    const syncMod = bank('sync.js');

    /* ---- the client ---- */
    {
      const calls = [];
      const pages = [
        { success: true, data: [tx({ id: 't1' }), tx({ id: 't2' })], meta: { count: 2, cursor: 'c1', hasMore: true } },
        { success: true, data: [tx({ id: 't3' })], meta: { count: 1, cursor: 'c2', hasMore: false } },
      ];
      const client = new bs.BankSyncClient(KEY, async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith('/v1/banks')) return res(200, { success: true, data: [
          { id: 'b1', name: 'Example', saltedgeProviderName: 'Example Bank', source: 'saltedge' },
          { id: 'b2', name: 'Other Bank', source: 'saltedge' },
        ] });
        if (url.endsWith('/banks/b1/accounts')) return res(200, { success: true, data: [
          { id: 'a1', bankId: 'b1', accountNumber: '****1234', accountName: 'Everyday', accountType: 'checking', currency: 'GBP', balance: 1, availableBalance: 1 },
        ] });
        if (url.endsWith('/banks/b2/accounts')) return res(200, { success: true, data: [
          { id: 'a9', bankId: 'b2', accountNumber: null, accountName: '', accountType: 'savings', currency: 'GBP' },
        ] });
        if (url.includes('/transactions')) return res(200, pages.shift());
        return res(404, { success: false, error: 'Not found' });
      });

      const accounts = await client.accounts();
      eq(calls[0].init.headers, { 'X-API-Key': KEY }, 'the key goes in X-API-Key');
      eq(calls[0].url, 'https://api.banksync.io/v1/banks', 'banks url');
      eq(accounts, [
        { key: 'b1/a1', bankId: 'b1', accountId: 'a1', bank: 'Example Bank', name: 'Everyday', number: '****1234', currency: 'GBP' },
        { key: 'b2/a9', bankId: 'b2', accountId: 'a9', bank: 'Other Bank', name: 'savings', number: null, currency: 'GBP' },
      ], 'accounts of every bank, provider name preferred');

      calls.length = 0;
      const list = await client.transactions('b1', 'a1', '2026-10-01', '2026-11-30');
      eq(list.map((t) => t.id), ['t1', 't2', 't3'], 'every page is read');
      eq(calls[0].url, 'https://api.banksync.io/v1/banks/b1/accounts/a1/transactions?from=2026-10-01&to=2026-11-30', 'first page url');
      eq(calls[1].url.endsWith('&cursor=c1'), true, 'the cursor is followed');
      eq(calls.length, 2, 'stops when hasMore is false, even with a cursor');

      const bad = (status, body = { success: false, error: 'x' }, headers) => new bs.BankSyncClient(KEY, async () => res(status, body, headers));
      await rejects(bad(401).accounts(), 'did not accept the API key', '401');
      await rejects(bad(403).accounts(), 'Standard plan', '403 names the plan and scope');
      await rejects(bad(409).accounts(), 'reconnect this bank', '409');
      await rejects(bad(429, {}, { 'retry-after': '12' }).accounts(), 'in 12 seconds', '429 says when');
      await rejects(bad(500, { success: false, error: 'Something broke' }).accounts(), 'BankSync: Something broke', 'other errors pass the message on');
      await rejects(bad(200, { success: false, error: 'Nope' }).accounts(), 'BankSync: Nope', 'success:false with 200 is still an error');
      await rejects(new bs.BankSyncClient(KEY, async () => { throw new TypeError('fetch failed'); }).accounts(),
        'Check your internet connection', 'no network');
    }

    /* ---- the mapping ---- */
    {
      const rows = toParsedRows([
        tx({ id: 'x1', amount: -8.7, debitAmount: 8.7, merchantName: 'Corner Cafe', description: 'CORNER CAFE 4412 CD 1234' }),
        tx({ id: 'x2', amount: 1200, creditAmount: 1200, debitAmount: 0, merchantName: '', description: 'EXAMPLE EMPLOYER LTD SALARY', providerCategory: '', category: 'Income' }),
        tx({ id: 'x3', amount: -0.29, debitAmount: 0.29, pending: true }),
        tx({ id: 'x4', amount: -19.99, debitAmount: 19.99 }),
        tx({ id: 'x5', amount: 'abc', date: 'soon' }),
        tx({ id: 'x6', amount: -1.005 }),
      ]);
      eq([rows[0].amountCents, rows[0].direction, rows[0].spentOn, rows[0].postedOn], [870, 'debit', '2026-11-05', '2026-11-05'],
        'money out: one-decimal amount to pence, dated');
      eq([rows[0].descriptorClean, rows[0].descriptorRaw], ['Corner Cafe', 'CORNER CAFE 4412 CD 1234'], 'merchant names it, description kept raw');
      eq([rows[0].features], [{ category: 'cafes' }], 'the provider category feeds the classifier');
      eq([rows[1].amountCents, rows[1].direction, rows[1].descriptorClean, rows[1].features], [120000, 'credit', 'EXAMPLE EMPLOYER LTD SALARY', { category: 'Income' }],
        'money in, named by description, category as fallback');
      eq([rows[2].amountCents, rows[2].notCompleted], [29, true], 'pending is marked');
      eq(rows[3].amountCents, 1999, 'no float drift on 19.99');
      eq([rows[4].amountCents, typeof rows[4].parseError], [null, 'string'], 'an unreadable row is kept with its reason');
      eq(Object.keys(rows[0].raw).sort(), ['id', 'source'], 'raw keeps no account details');
      eq(rows.map((r) => r.rowIndex), [0, 1, 2, 3, 4, 5], 'row order kept');
    }

    /* ---- the keychain store ---- */
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-bank-test-'));
    const fakeCrypto = (available = true) => ({
      isAvailable: () => available,
      encrypt: (s) => Buffer.from(Buffer.from(s).toString('base64').split('').reverse().join('')),
      decrypt: (b) => Buffer.from(b.toString().split('').reverse().join(''), 'base64').toString(),
    });
    {
      const secrets = { file: creds.secretsFile(dir), crypto: fakeCrypto() };
      eq(creds.readSaved(secrets), { apiKey: null, accounts: [], links: {}, names: {} }, 'nothing saved yet');
      creds.writeSaved(secrets, { apiKey: KEY, accounts: [], links: { 1: 'b1/a1' } });
      eq(fs.readFileSync(secrets.file, 'latin1').includes('bsk_'), false, 'the key is not on disk in the clear');
      eq(creds.readSaved(secrets).apiKey, KEY, 'it reads back');
      eq(creds.readSaved(secrets).names, {}, 'a file saved before names existed reads back with none');
      fs.writeFileSync(secrets.file, secrets.crypto.encrypt(JSON.stringify({ apiKey: KEY, accounts: [], links: { '7': 'b1/a1', '8': ['b1/a2', 'b1/a3'] } })));
      eq(creds.readSaved(secrets).links, { '7': ['b1/a1'], '8': ['b1/a2', 'b1/a3'] }, 'a file saved before pots (one key per account) reads back as a list of one');
      throws(() => creds.writeSaved({ ...secrets, crypto: fakeCrypto(false) }, { apiKey: KEY, accounts: [], links: {} }),
        'no keychain', 'nothing is written without a keychain');
      creds.clearSaved(secrets);
      eq(fs.existsSync(secrets.file), false, 'forgetting removes the file');
    }

    /* ---- the flow ---- */
    {
      const secrets = { file: path.join(dir, 'flow.bin'), crypto: fakeCrypto() };
      let accounts = [
        { key: 'b1/a1', bankId: 'b1', accountId: 'a1', bank: 'Example Bank', name: 'Everyday', number: '****1234', currency: 'GBP' },
        { key: 'b1/a2', bankId: 'b1', accountId: 'a2', bank: 'Example Bank', name: 'Saver', number: null, currency: 'GBP' },
      ];
      const api = {
        keys: [],
        accounts: async () => accounts,
        transactions: async (b, a, from, to) => { api.last = { b, a, from, to }; return [tx({ amount: -3.2 })]; },
      };
      let clock = new Date('2026-11-30T10:00:00Z');
      const sync = syncMod.createBankSync({ secrets, client: (k) => { api.keys.push(k); return api; }, now: () => clock });

      eq(sync.status(), { encryptionAvailable: true, hasKey: false, accounts: [] }, 'fresh status');
      await rejects(sync.saveKey('hello'), 'not a BankSync API key', 'a non-key is refused');
      await rejects(sync.fetchRows(7, '2026-11'), 'API key in Settings', 'fetch needs a key');
      let st = await sync.saveKey(`  ${KEY}  `);
      eq([st.hasKey, st.accounts.map((a) => a.label), api.keys.at(-1)], [true, ['Example Bank Everyday ••1234', 'Example Bank Saver'], KEY],
        'the key is checked by listing its accounts, trimmed');
      eq(JSON.stringify(st).includes('bsk_'), false, 'the key never appears in the status');

      const failing = syncMod.createBankSync({ secrets: { file: path.join(dir, 'f.bin'), crypto: fakeCrypto() },
        client: () => ({ accounts: async () => { throw new Error('BankSync did not accept the API key.'); } }), now: () => clock });
      await rejects(failing.saveKey(KEY), 'did not accept', 'a rejected key is not saved');
      eq(failing.status().hasKey, false, 'nothing saved after a rejected key');

      await rejects(sync.fetchRows(7, '2026-11'), 'not linked', 'an unlinked account is refused');
      throws(() => sync.link('b9/zz', 7), 'no longer in BankSync', 'an unknown bank account is refused');
      st = sync.link('b1/a1', 7);
      eq(st.accounts.map((a) => a.linkedAccountId), [7, null], 'linked');
      st = sync.link('b1/a2', 7);
      eq(st.accounts.map((a) => a.linkedAccountId), [7, 7], 'two bank accounts (a bank\'s pots) can share one account');
      const both = await sync.fetchRows(7, '2026-11');
      eq([both.length, both.map((r) => r.rowIndex)], [2, [0, 1]], 'an account takes the rows of every bank account linked to it, numbered once');
      const one = await sync.fetchRows(7, '2026-11', null, null, ['b1/a2']);
      eq([one.length, api.last.a], [1, 'a2'], 'only the bank accounts named are read');
      await rejects(sync.fetchRows(8, '2026-11', null, null, ['b1/a2']), 'not linked', 'a bank account linked to another account is not read for this one');
      st = sync.link('b1/a2', 8);
      eq(st.accounts.map((a) => a.linkedAccountId), [7, 8], 'linking a bank account elsewhere takes it from the first account only');
      st = sync.link('b1/a2', null);
      st = sync.link('b1/a1', null);
      eq(st.accounts.map((a) => a.linkedAccountId), [null, null], 'unlinked');
      sync.link('b1/a1', 7);

      const rows = await sync.fetchRows(7, '2026-11');
      eq(api.last, { b: 'b1', a: 'a1', from: '2026-11-01', to: '2026-11-30' }, 'with no start, a month fetches from its 1st to its end');
      eq([rows.length, rows[0].amountCents, rows[0].direction], [1, 320, 'debit'], 'rows come back mapped');
      await sync.fetchRows(7, '2026-11', '2026-10-15');
      eq(api.last, { b: 'b1', a: 'a1', from: '2026-10-15', to: '2026-11-30' }, 'a chosen start in the month before is passed to BankSync');
      await sync.fetchRows(7, '2026-11', '2026-10-01');
      eq(api.last.from, '2026-10-01', 'the 1st of the month before is the earliest start');
      await sync.fetchRows(7, '2026-11', '2026-11-30');
      eq(api.last.from, '2026-11-30', 'the end itself is the latest start');
      api.last = null;
      await rejects(sync.fetchRows(7, '2026-11', '2026-09-30'), 'from 1 October 2026', 'a start before the month before is refused');
      await rejects(sync.fetchRows(7, '2026-11', '2026-12-01'), 'to 30 November 2026', 'a start after the end is refused');
      await rejects(sync.fetchRows(7, '2026-11', '2026-11-31'), 'not a date', 'a day the month does not have is refused');
      await rejects(sync.fetchRows(7, '2026-11', 'soon'), 'not a date', 'a start that is not a date is refused');
      eq(api.last, null, 'nothing is asked of BankSync when the start is refused');
      clock = new Date('2026-11-12T10:00:00Z');
      await sync.fetchRows(7, '2026-11');
      eq([api.last.from, api.last.to], ['2026-11-01', '2026-11-12'], 'never later than today');
      await rejects(sync.fetchRows(7, '2026-11', '2026-11-13'), 'to 12 November 2026', 'a start after today is refused');
      eq(syncMod.monthWindow('2026-01', new Date('2026-06-01T00:00:00Z')), { earliest: '2025-12-01', from: '2026-01-01', to: '2026-01-31' }, 'January starts on its 1st and can reach back to December');
      eq(syncMod.monthWindow('2026-01', new Date('2026-06-01T00:00:00Z'), '2025-12-01').from, '2025-12-01', 'December 1st is allowed for January');

      accounts = accounts.slice(1);
      st = await sync.refresh();
      eq([st.accounts.length, st.accounts[0].linkedAccountId], [1, null], 'a refresh drops links to accounts that went away');
      sync.link('b1/a2', 3);
      st = await sync.saveKey(KEY);
      eq(st.accounts[0].linkedAccountId, 3, 'a new key keeps links it can still see');

      /* renaming a bank account */
      st = sync.rename('b1/a2', '  Rainy day pot  ');
      eq([st.accounts[0].label, st.accounts[0].bankLabel], ['Rainy day pot', 'Example Bank Saver'],
        'a rename is the label, trimmed; BankSync\'s own label is kept beside it');
      eq(sync.status().accounts[0].label, 'Rainy day pot', 'the name is saved');
      st = await sync.refresh();
      eq(st.accounts[0].label, 'Rainy day pot', 'a refresh keeps the name');
      st = await sync.saveKey(KEY);
      eq(st.accounts[0].label, 'Rainy day pot', 'a new key keeps the name of an account it still sees');
      st = sync.rename('b1/a2', '   ');
      eq(st.accounts[0].label, 'Example Bank Saver', 'an empty name restores BankSync\'s label');
      throws(() => sync.rename('b9/zz', 'Holiday'), 'no longer in BankSync', 'an unknown bank account cannot be renamed');
      sync.rename('b1/a2', 'Rainy day pot');
      const keep = accounts;
      accounts = [];
      await sync.refresh();
      accounts = keep;
      st = await sync.refresh();
      eq(st.accounts[0].label, 'Example Bank Saver', 'the name goes with an account that went away');

      st = sync.rename('b1/a2', 'x'.repeat(80));
      eq(st.accounts[0].label.length, 60, 'a name is capped at 60 characters');

      /* writes that land while BankSync is being asked are kept */
      const deferred = () => { let release; const promise = new Promise((r) => { release = r; }); return { promise, release }; };
      let gate = deferred();
      api.accounts = async () => { await gate.promise; return accounts; };
      const pending = sync.refresh();
      sync.rename('b1/a2', 'Rainy day pot');
      sync.link('b1/a2', 5);
      gate.release();
      st = await pending;
      eq([st.accounts[0].label, st.accounts[0].linkedAccountId], ['Rainy day pot', 5],
        'a rename and a link made during a refresh survive it');
      gate = deferred();
      const pendingKey = sync.saveKey(KEY);
      sync.rename('b1/a2', 'Holiday fund');
      gate.release();
      st = await pendingKey;
      eq(st.accounts[0].label, 'Holiday fund', 'a rename made while a new key is checked survives it');
      gate = deferred();
      const pendingAfterForget = sync.refresh();
      sync.forget();
      gate.release();
      await rejects(pendingAfterForget, 'removed', 'a refresh that ends after the key was removed does not bring it back');
      eq(sync.status().hasKey, false, 'the key stays removed');
      api.accounts = async () => accounts;
      st = await sync.saveKey(KEY);

      st = sync.forget();
      eq([st.hasKey, st.accounts.length], [false, 0], 'forget removes the key and the links');

      const locked = syncMod.createBankSync({ secrets: { file: path.join(dir, 'l.bin'), crypto: fakeCrypto(false) }, client: () => api, now: () => clock });
      eq(locked.status().encryptionAvailable, false, 'no keychain is reported');
      await rejects(locked.saveKey(KEY), 'no keychain', 'and nothing is saved');
    }

    /* ---- the window is the computer's own day, as the upload sheet's is ---- */
    {
      const { pathToFileURL } = require('url');
      const { fetchWindow } = await import(pathToFileURL(path.join(root, 'renderer', 'lib', 'imports.js')).href);
      const tzBefore = process.env.TZ;
      const cases = [
        ['Europe/London', '2026-07', '2026-07-01T00:30:00+01:00', '2026-07-01'],
        ['Australia/Sydney', '2026-12', '2026-12-01T08:00:00+11:00', '2026-12-01'],
        ['America/New_York', '2026-11', '2026-11-30T21:00:00-05:00', '2026-11-30'],
      ];
      for (const [tz, month, instant, today] of cases) {
        process.env.TZ = tz;
        const now = new Date(instant);
        const r = fetchWindow(month, now);
        const w = syncMod.monthWindow(month, now);
        eq(w.to, today, `${tz}: the end is the local day`);
        eq([w.from, w.to], [r.from, r.max], `${tz}: the main process and the sheet agree on the window's start and its latest end`);
        eq(syncMod.monthWindow(month, now, r.from, r.to).to, r.to, `${tz}: the sheet's default end is accepted`);
        eq(syncMod.monthWindow(month, now, r.from).from, r.from, `${tz}: the sheet's default start is accepted`);
        eq(syncMod.monthWindow(month, now, r.to).from, r.to, `${tz}: the sheet's latest start is accepted`);
        eq(syncMod.monthWindow(month, now, r.min).from, r.min, `${tz}: the sheet's earliest start is accepted`);
      }
      if (tzBefore === undefined) delete process.env.TZ; else process.env.TZ = tzBefore;

      // A month whose 1st is still to come starts today, never after its end.
      const early = new Date(2026, 10, 27, 12, 0);
      eq(syncMod.monthWindow('2026-12', early), { earliest: '2026-11-01', from: '2026-11-27', to: '2026-11-27' },
        'a month not started yet: the default start is today, not its 1st');
      eq(fetchWindow('2026-12', early), { min: '2026-11-01', from: '2026-11-27', to: '2026-11-27', max: '2026-11-27' }, 'and the sheet says the same');
      throws(() => syncMod.monthWindow('2026-12', early, '2026-12-01'), 'to 27 November 2026', 'a start after the end is refused');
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
      const rows = toParsedRows([tx({ id: 'y1' }), tx({ id: 'y2' })]);
      const imports = repo('imports.js');
      const added = imports.addSyncedRows(db, { monthId: month, accountId: acct, filename: 'Bank, 2026-11', rows });
      eq([added.rowCount, added.filename], [2, 'Bank, 2026-11'], 'rows are added as a file');
      const review = imports.getReview(db, month);
      const mine = review.accounts.find((a) => a.account.id === acct);
      eq([mine.files.length, mine.rows.length, mine.rows[0].name], [1, 2, 'Corner Cafe'], 'the review shows them, an account with no bank included');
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
