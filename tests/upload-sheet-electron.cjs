/* ============================================================
   Upload transactions sheet renderer test.

   Mounts the real sheet inside the real store, in a hidden BrowserWindow,
   against a fake window.api that keeps a small upload server of its own, the
   way settings-categories-electron.cjs mounts its section. What it holds the
   sheet to:

     - the upload step draws one drop zone for every statement, holds the
       files dropped or chosen there (unsent) beside the ones already in the
       upload, and at Review asks in one dialog which account each held file
       is for, started on the backend's guess; it sends them in order, says
       each refusal on its file's line, sets an account's bank up on that
       line when a statement needs one and retries the file, and goes on to
       Review once every file is in (straight there when none is held);
     - the review is one list with a separator per account, label chips
       coloured by severity, blocked rows sunk and inert, filter chips across
       every account, the rows outside the month folded away, and every
       transfer in one closed section at the foot, under its account;
     - every decision (name, category, transfer, tick, "Same as existing")
       goes through importUpdateRow and the review is read again;
     - the over-plan line is computed locally, Confirm imports and refreshes
       the month, and Undo puts an import back to pending;
     - the box puts the statements first and Fetch from bank under them, and
       the fetch section stays, greyed with a line saying what to do in
       Settings, when there is no bank or nothing is linked; its dates read
       "28 Nov", end on today or the month's own end if that is past, and
       never reach past today.
       The page links the app's real stylesheet for those layout checks.

   Also unit-tests the pure helpers in renderer/lib/imports.js.

   esbuild compiles the JSX (the same bundler the app ships with).

   Run with:  npx electron tests/upload-sheet-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-upload-sheet-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const PAGE_SUITE = /* js */ `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider, useStore } from './renderer/store.jsx';
import { UploadSheet } from './renderer/Upload.jsx';
import { confirmReceipt, fetchWindow, importOutcome, onlyOutOfMonth, splitTransfers, willReturn } from './renderer/lib/imports.js';

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

/* ---- the fake upload server ------------------------------------------- */
const LLOYDS = { id: 1, name: 'Lloyds', preset: 'lloyds' };
const account = (id, name, bankId) => ({
  id, name, kind: 'main', owner_member_id: null, color: '#888888', sort_order: id,
  bank_id: bankId, account_identifier: null, bank_product: null,
});
const server = {
  banks: [LLOYDS],
  accounts: [account(1, 'Main', 1), account(2, 'Joint', null), account(3, 'Travel', null)],
  batch: null,
  files: [],     // { id, accountId, filename, rowCount }
  rows: [],      // ImportRowRead, with accountId
  history: [],
  plan: [
    { itemId: 1, categoryId: 11, name: 'Groceries', plannedCents: 30000, actualCents: 28000 },
    { itemId: 2, categoryId: 12, name: 'Eating out', plannedCents: 5000, actualCents: 5000 },
    { itemId: 3, categoryId: 13, name: 'Fuel', plannedCents: 10000, actualCents: 2000 },
  ],
  categories: [
    { id: 11, name: 'Groceries', groupId: 1, groupName: 'Food', inMonth: true },
    { id: 12, name: 'Eating out', groupId: 1, groupName: 'Food', inMonth: true },
    { id: 13, name: 'Fuel', groupId: 2, groupName: 'Car', inMonth: true },
    { id: 14, name: 'Gifts', groupId: 3, groupName: 'Other', inMonth: false },
  ],
  calls: { guesses: [], added: [], removed: [], updates: [], bankCreate: [], setBank: [], confirm: [], discard: [], undo: [], getMonth: 0, fetched: [] },
  // The bank connection's status; null is no key, so no Fetch from bank.
  bankStatus: null,
};

/* A row as the review reads it, with the account it belongs to beside it. */
const L = {
  dup: { key: 'possible_duplicate', severity: 'warn', text: 'Possible duplicate' },
  low: { key: 'low_confidence', severity: 'warn', text: 'Check category' },
  oom: { key: 'out_of_month', severity: 'warn', text: 'Outside this month' },
  nim: { key: 'not_in_month', severity: 'warn', text: "Not in this month's plan" },
  imported: { key: 'already_imported', severity: 'block', text: 'Already imported' },
  credit: { key: 'credit', severity: 'warn', text: 'Money in' },
  refund: { key: 'refund', severity: 'info', text: 'Refund' },
  pending: { key: 'not_completed', severity: 'block', text: 'Not completed' },
  parse: { key: 'parse_error', severity: 'block', text: "Couldn't read" },
  transfer: { key: 'transfer', severity: 'info', text: 'Transfer' },
  uncat: { key: 'uncategorised', severity: 'warn', text: 'No category' },
};
const row = (id, accountId, o = {}) => ({
  id, accountId, fileId: accountId === 1 ? 201 : 202, rowIndex: id,
  postedOn: 'spentOn' in o ? o.spentOn : '2026-10-05', spentOn: 'spentOn' in o ? o.spentOn : '2026-10-05',
  amountCents: 'amountCents' in o ? o.amountCents : 1000, direction: o.direction || 'debit',
  descriptorRaw: (o.name || 'SHOP').toUpperCase(), descriptorClean: (o.name || 'SHOP').toUpperCase(),
  features: {}, parseError: o.parseError || null, notCompleted: false,
  categoryId: 'categoryId' in o ? o.categoryId : 11, name: o.name || 'Shop', kind: o.kind || 'spend',
  included: !!o.included, teaches: !!o.teaches, prediction: null, labels: o.labels || [], duplicates: o.duplicates || [],
  writesAs: o.writesAs || (o.direction === 'credit' ? 'money_back' : 'entry'),
  refund: o.refund || null, refundCandidates: o.refundCandidates || [],
  decisions: { categoryId: null, name: null, kind: null, included: null, linkedEntryId: o.linkedEntryId || null, refundOf: null },
});
const shellBuy = { ref: { kind: 'row', id: 4 }, spentOn: '2026-10-05', amountCents: 3000, remainingCents: 3000, name: 'Shell', categoryId: 13, categoryName: 'Fuel', month: '2026-10', sameMonth: true };
const rentBuy = { ref: { kind: 'entry', id: 960 }, spentOn: '2026-10-01', amountCents: 50000, remainingCents: 50000, name: 'Rent share', categoryId: 15, categoryName: 'Housing', month: '2026-10', sameMonth: true };
const jacketBuy = { ref: { kind: 'entry', id: 950 }, spentOn: '2026-09-20', amountCents: 6000, remainingCents: 6000, name: 'Jacket', categoryId: 14, categoryName: 'Gifts', month: '2026-09', sameMonth: false };
const reviewRows = () => [
  row(1, 1, { name: 'Tesco', spentOn: '2026-10-03', amountCents: 4210, included: true }),
  row(2, 1, { name: 'Corner shop', amountCents: 500, labels: [L.imported] }),
  row(3, 1, { name: 'Pret', categoryId: 12, amountCents: 800, included: true }),
  row(4, 1, { name: 'Shell', categoryId: 13, amountCents: 3000, labels: [L.low] }),
  row(5, 1, { name: 'Old shop A', spentOn: '2026-09-02', labels: [L.oom] }),
  row(6, 1, { name: 'Old shop B', spentOn: '2026-09-12', labels: [L.oom] }),
  row(7, 1, { name: 'Old shop C', spentOn: '2026-08-30', labels: [L.oom] }),
  row(8, 1, { name: 'Sainsburys', amountCents: 1234, labels: [L.dup],
    duplicates: [{ id: 900, spentOn: '2026-10-04', amountCents: 1234, name: 'Sainsburys big shop', categoryName: 'Groceries' }] }),
  row(9, 2, { name: 'Pending', amountCents: 2000, labels: [L.pending] }),
  row(10, 2, { name: 'GARBLED', categoryId: null, amountCents: null, spentOn: null, parseError: 'The amount "x" is not a number.', labels: [L.parse] }),
  row(11, 2, { name: 'Card shop', categoryId: 14, amountCents: 1500, labels: [L.nim], teaches: true }),
  row(12, 2, { name: 'To savings', kind: 'transfer', categoryId: null, amountCents: 10000, labels: [L.transfer] }),
  row(13, 2, { name: 'Florist', categoryId: 14, amountCents: 2500, included: true }),
  row(14, 2, { name: 'Mystery', categoryId: null, amountCents: 700, labels: [L.uncat] }),
  row(15, 2, { name: 'Shell refund', categoryId: 13, amountCents: 1000, direction: 'credit', writesAs: 'refund', included: true, labels: [L.refund],
    refund: { purchase: shellBuy, suggested: true }, refundCandidates: [shellBuy, jacketBuy] }),
  row(16, 2, { name: 'Cashback', categoryId: null, amountCents: 300, direction: 'credit', labels: [L.credit] }),
  // A transfer on Main as well as Joint's, and Travel's only row is one.
  row(17, 1, { name: 'To joint', kind: 'transfer', categoryId: null, amountCents: 20000, labels: [L.transfer] }),
  row(18, 3, { name: 'Travel top-up', kind: 'transfer', categoryId: null, amountCents: 5000, labels: [L.transfer] }),
];

const review = () => ({
  month: { id: 1, month: '2026-10' },
  batch: server.batch,
  accounts: server.accounts.map((a) => ({
    account: a,
    bank: server.banks.find((b) => b.id === a.bank_id) || null,
    files: server.files.filter((f) => f.accountId === a.id).map((f) => ({ id: f.id, filename: f.filename, rowCount: f.rowCount, createdAt: '' })),
    rows: server.rows.filter((r) => r.accountId === a.id),
  })),
  plan: server.plan,
  categories: server.categories,
});

window.api = {
  bootstrap: async () => ({
    settings: { currency: '£', theme: 'slate', members: [], accounts: server.accounts },
    monthList: [{ id: 1, month: '2026-10' }],
    activeMonth: '2026-10',
  }),
  settingsUpdate: async (patch) => { server.calls.settings = [...(server.calls.settings || []), patch]; return { ok: true }; },
  getMonth: async () => { server.calls.getMonth += 1; return { month: '2026-10', incomes: [], groups: [] }; },
  importReview: async () => { server.calls.reviews = (server.calls.reviews || 0) + 1; return review(); },
  // Applies the patch to the row's effective fields, as the server would
  // after recomputing; null puts a field back to its default.
  importUpdateRow: async (rowId, patch) => {
    server.calls.updates.push([rowId, patch]);
    server.rows = server.rows.map((r) => {
      if (r.id !== rowId) return r;
      const next = { ...r, decisions: { ...r.decisions } };
      for (const [k, v] of Object.entries(patch)) {
        next.decisions[k] = v;
        if (k !== 'linkedEntryId' && v !== null) next[k] = v;
      }
      if (patch.kind === 'transfer') next.labels = [...r.labels.filter((l) => l.key !== 'transfer'), L.transfer];
      if (patch.kind === 'spend') next.labels = r.labels.filter((l) => l.key !== 'transfer');
      return next;
    });
    return { ok: true };
  },
  // Every purchase, whatever the shop; the query filters by name or category.
  importRefundOptions: async (rowId, query) => {
    server.calls.refundQueries = [...(server.calls.refundQueries || []), [rowId, query]];
    const q = query.toLowerCase();
    return [rentBuy, shellBuy, jacketBuy].filter((p) => !q || (p.name + ' ' + p.categoryName).toLowerCase().includes(q));
  },
  importHistory: async () => server.history.map((h) => ({ ...h })),
  banks: async () => server.banks.map((b) => ({ ...b })),
  // The guess: "acct:N" at the start of a file's text names account N.
  importGuessAccount: async (text) => {
    server.calls.guesses.push(text);
    const m = /^acct:(\\d+)/.exec(text);
    return { accountId: m ? Number(m[1]) : null };
  },
  // The preload resolves needs_bank rather than throwing; other refusals throw.
  importAddFile: async ({ accountId, filename, text }) => {
    server.calls.added.push({ accountId, filename, text });
    const acc = server.accounts.find((a) => a.id === accountId);
    if (/other-account/.test(text)) throw new Error('This is the statement for ••1234, not ' + acc.name + '.');
    if (acc.bank_id == null) {
      const revolut = /revolut/.test(filename);
      return { status: 'needs_bank', message: 'Choose the bank for this account first.', preset: revolut ? 'revolut' : 'natwest', products: revolut ? ['Current', 'Savings'] : null };
    }
    if (server.files.some((f) => f.filename === filename)) throw new Error('That file is already in this upload.');
    if (!server.batch) server.batch = { id: 7, status: 'pending', createdAt: '2026-10-18 10:00:00' };
    const file = { id: server.files.length + 100, accountId, filename, rowCount: 3 };
    server.files.push(file);
    return { status: 'added', file: { ...file, batchId: 7 } };
  },
  bankCreate: async (name, preset) => {
    server.calls.bankCreate.push([name, preset]);
    const bank = { id: server.banks.length + 1, name, preset };
    server.banks.push(bank);
    return { ...bank };
  },
  bankSyncStatus: async () => {
    if (server.bankStatusGate) await server.bankStatusGate;
    if (server.bankStatusError) throw new Error(server.bankStatusError);
    return server.bankStatus || { encryptionAvailable: true, hasKey: false, accounts: [] };
  },
  bankSyncFetch: async (monthId, accountId, from, to, keys) => {
    if (server.fetchRefusal) throw new Error(server.fetchRefusal);
    server.calls.fetched.push([monthId, accountId, from, to, keys]);
    return { id: 300 + server.calls.fetched.length, batchId: 7, filename: 'Bank, 2026-10', rowCount: 2 };
  },
  accountSetBank: async (accountId, bankId, product) => {
    server.calls.setBank.push([accountId, bankId, product]);
    server.accounts = server.accounts.map((a) => (a.id === accountId ? { ...a, bank_id: bankId, bank_product: product } : a));
    return { ok: true };
  },
  importConfirm: async (batchId) => {
    server.calls.confirm.push(batchId);
    server.history.unshift({ id: batchId, importedAt: '2026-10-18 10:30:00', filenames: server.files.map((f) => f.filename), entries: 3 });
    server.batch = null; server.files = []; server.rows = [];
    return { entries: 3, totalCents: 7510, linked: 1, linesCreated: 1 };
  },
  importUndo: async (batchId) => {
    server.calls.undo.push(batchId);
    server.history = server.history.filter((h) => h.id !== batchId);
    server.batch = { id: batchId, status: 'pending', createdAt: '2026-10-18 10:00:00' };
    server.files = [
      { id: 201, accountId: 1, filename: 'main-oct.csv', rowCount: 8 },
      { id: 202, accountId: 2, filename: 'joint-oct.csv', rowCount: 5 },
    ];
    server.rows = reviewRows();
    return { ok: true };
  },
  importDiscard: async (batchId) => {
    server.calls.discard.push(batchId);
    server.batch = null; server.files = []; server.rows = [];
    return { ok: true };
  },
  importRemoveFile: async (fileId) => {
    server.calls.removed.push(fileId);
    server.files = server.files.filter((f) => f.id !== fileId);
    server.rows = server.rows.filter((r) => r.fileId !== fileId);
    return { ok: true };
  },
};

const host = document.getElementById('root');
let root = null;
let closed = 0;
// The app's toast lives in main.jsx; this stands in for it, showing the
// store's live message where the suite can read it.
function ToastProbe() {
  const { toastMsg } = useStore();
  return createElement('output', { 'data-toast': toastMsg ? toastMsg.tone : '' }, toastMsg ? toastMsg.message : '');
}
// 'props' may give the sheet a month, its period and the day it takes as today.
const mount = async (props = {}) => {
  if (root) root.unmount();
  closed = 0;
  root = createRoot(host);
  root.render(createElement(StoreProvider, null,
    createElement(UploadSheet, { month: '2026-10', currency: '£', onClose: () => { closed += 1; }, ...props }),
    createElement(ToastProbe)));
  await settle();
};
const toastText = () => (document.querySelector('[data-toast]') || {}).textContent || '';
const text = () => document.body.textContent;
const box = () => document.querySelector('[data-upload-box]');
const heldNames = () => (box() ? [...box().querySelectorAll('[data-held-file]')].map((l) => l.querySelector('.upload-file-name').textContent) : []);
const dialog = () => document.querySelector('.modal[role="dialog"]');
const byLabel = (label) => document.querySelector('[aria-label="' + label + '"]');
const buttonNamed = (label) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent.trim().toLowerCase().startsWith(label.toLowerCase()));
const press = async (el, name) => {
  check(name + ' is there to press', !!el, text().slice(0, 300));
  if (el) el.click();
  await settle();
};
const setValue = async (el, value) => {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  await settle();
};
// A file as the tests hand it over: a name, or [name, text]. The fake
// guess reads "acct:N" at the start of the text.
const fileOf = (f) => {
  const [n, body] = Array.isArray(f) ? f : [f, 'Date,Description,Value\\n'];
  return new File([body], n, { type: 'text/csv' });
};
// Hands files to the box's picker, the way choosing them in the dialog does.
const choose = async (files) => {
  const input = box() && box().querySelector('input[type="file"]');
  if (!input) return;
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(fileOf(f));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
// Drops files on the box.
const drop = async (files) => {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(fileOf(f));
  const target = box() && box().querySelector('.upload-drop');
  if (target) target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  await settle();
};

/* ---- the pure helper: what Confirm would do, and what goes over ------ */
function unitTests() {
  const lbl = (key, severity) => ({ key, severity, text: key });
  const r = (o) => ({ included: true, kind: 'spend', writesAs: 'entry', categoryId: 11, amountCents: 1000, labels: [], decisions: { linkedEntryId: null }, ...o });
  const plan = [
    { itemId: 1, categoryId: 11, name: 'Groceries', plannedCents: 30000, actualCents: 28000 },
    { itemId: 2, categoryId: 12, name: 'Eating out', plannedCents: 5000, actualCents: 5000 },
    { itemId: 3, categoryId: 13, name: 'Fuel', plannedCents: 10000, actualCents: 2000 },
  ];
  const categories = [
    { id: 11, name: 'Groceries' }, { id: 12, name: 'Eating out' }, { id: 13, name: 'Fuel' }, { id: 14, name: 'Gifts' },
  ];
  const out = importOutcome({ plan, categories, accounts: [
    { rows: [
      r({ categoryId: 11, amountCents: 4210 }),
      r({ categoryId: 12, amountCents: 800 }),
      r({ categoryId: 13, amountCents: 3000 }),
      r({ categoryId: 11, amountCents: 999, included: false }),
    ] },
    { rows: [
      r({ categoryId: 14, amountCents: 2500 }),
      r({ categoryId: null, amountCents: 5000, writesAs: 'money_back', included: false, labels: [lbl('credit', 'warn')] }),
      r({ categoryId: 11, amountCents: 7000, kind: 'transfer' }),
      r({ categoryId: 11, amountCents: 1234, decisions: { linkedEntryId: 900 } }),
      r({ categoryId: 11, amountCents: null, labels: [lbl('parse_error', 'block')] }),
    ] },
  ] });
  check('unit: counts only the rows Confirm writes', out.count === 4, JSON.stringify(out));
  check('unit: totals them in pence', out.totalCents === 10510, out.totalCents + '');
  check('unit: counts the matched rows apart', out.linked === 1, out.linked + '');
  check('unit: a line already at plan goes over by what is added', JSON.stringify(out.over.find((o) => o.name === 'Eating out')) === '{"categoryId":12,"name":"Eating out","overCents":800}', JSON.stringify(out.over));
  check('unit: over is actual plus the ticked rows, less the plan', out.over.find((o) => o.name === 'Groceries') && out.over.find((o) => o.name === 'Groceries').overCents === 2210, JSON.stringify(out.over));
  check('unit: a category with no plan line is over by all of it', out.over.find((o) => o.name === 'Gifts') && out.over.find((o) => o.name === 'Gifts').overCents === 2500, JSON.stringify(out.over));
  check('unit: a line with room left is not listed', !out.over.some((o) => o.name === 'Fuel'), JSON.stringify(out.over));
  check('unit: the worst first', out.over.map((o) => o.name).join() === 'Gifts,Groceries,Eating out', out.over.map((o) => o.name).join());
  const none = importOutcome({ plan, categories, accounts: [{ rows: [r({ categoryId: 13, amountCents: 100 })] }] });
  check('unit: nothing over is an empty list', none.over.length === 0 && none.count === 1, JSON.stringify(none));
  // Bootstrapping: a past month's rows matched to hand-typed entries carry no
  // category of their own, and matching them is still something to confirm.
  const matchedOnly = importOutcome({ plan, categories, accounts: [{ rows: [
    r({ categoryId: null, included: false, labels: [lbl('uncategorised', 'warn')], decisions: { linkedEntryId: 900 } }),
  ] }] });
  check('unit: a matched row with no category of its own still counts as matched', matchedOnly.linked === 1 && matchedOnly.count === 0, JSON.stringify(matchedOnly));
  // An unticked row whose category you picked teaches the classifier on
  // confirm; the server says which rows do, and the footer counts them.
  const taught = importOutcome({ plan, categories, accounts: [{ rows: [
    r({ included: false, teaches: true }), r({ included: false, teaches: true }), r({ included: false }),
  ] }] });
  check('unit: rows that only teach are counted apart', taught.learnt === 2 && taught.count === 0, JSON.stringify(taught));
  // Money in: a refund nets against its purchase's line, money back is income.
  const back = importOutcome({ plan, categories, accounts: [{ rows: [
    r({ categoryId: 12, amountCents: 800 }),
    r({ categoryId: 12, amountCents: 500, writesAs: 'refund' }),
    r({ categoryId: null, amountCents: 300, writesAs: 'money_back' }),
    r({ categoryId: null, amountCents: 900, writesAs: 'money_back', included: false }),
    r({ categoryId: 12, amountCents: 200, writesAs: 'refund', kind: 'transfer' }),
  ] }] });
  check('unit: refunds and money back are counted apart from entries',
    back.count === 1 && back.refunds === 1 && back.refundCents === 500 && back.moneyBack === 1 && back.moneyBackCents === 300, JSON.stringify(back));
  check('unit: a refund takes off what its line goes over by',
    JSON.stringify(back.over) === '[{"categoryId":12,"name":"Eating out","overCents":300}]', JSON.stringify(back.over));
  check('unit: willReturn says what money in writes',
    willReturn(r({ writesAs: 'refund' })) === 'refund' && willReturn(r({ writesAs: 'money_back' })) === 'money_back' && willReturn(r({ writesAs: 'refund', included: false })) === null && willReturn(r({})) === null);
  const pounds = (cents) => '£' + (cents / 100).toFixed(2);
  check('unit: the receipt names refunds and money back',
    confirmReceipt({ entries: 2, totalCents: 14000, linked: 0, linesCreated: 0, learnt: 0, refunds: 2, refundCents: 9000, moneyBack: 1, moneyBackCents: 300 }, pounds) === 'Imported 2 entries · £140.00, 2 refunds · £90.00, £3.00 money back.',
    confirmReceipt({ entries: 2, totalCents: 14000, linked: 0, linesCreated: 0, learnt: 0, refunds: 2, refundCents: 9000, moneyBack: 1, moneyBackCents: 300 }, pounds));
  check('unit: with only money back, no "0 entries"',
    confirmReceipt({ entries: 0, totalCents: 0, linked: 0, linesCreated: 0, learnt: 0, refunds: 0, refundCents: 0, moneyBack: 1, moneyBackCents: 300 }, pounds) === '£3.00 money back.',
    confirmReceipt({ entries: 0, totalCents: 0, linked: 0, linesCreated: 0, learnt: 0, refunds: 0, refundCents: 0, moneyBack: 1, moneyBackCents: 300 }, pounds));
  check('unit: the receipt says what was imported',
    confirmReceipt({ entries: 3, totalCents: 7510, linked: 1, linesCreated: 1, learnt: 0 }, pounds) === 'Imported 3 entries · £75.10, 1 matched, 1 new plan line.',
    confirmReceipt({ entries: 3, totalCents: 7510, linked: 1, linesCreated: 1, learnt: 0 }, pounds));
  check('unit: and what was learnt',
    confirmReceipt({ entries: 1, totalCents: 250, linked: 0, linesCreated: 0, learnt: 2 }, pounds) === 'Imported 1 entry · £2.50, 2 learnt.',
    confirmReceipt({ entries: 1, totalCents: 250, linked: 0, linesCreated: 0, learnt: 2 }, pounds));
  check('unit: with nothing imported, only what was learnt',
    confirmReceipt({ entries: 0, totalCents: 0, linked: 0, linesCreated: 0, learnt: 3 }, pounds) === 'Learnt 3 categories.',
    confirmReceipt({ entries: 0, totalCents: 0, linked: 0, linesCreated: 0, learnt: 3 }, pounds));
  // "No category" is an amber chip but not a reason to look: a row with no
  // category outside the month still folds, as most of a long statement does.
  check('unit: a row outside the month with no category yet still folds',
    onlyOutOfMonth({ labels: [lbl('uncategorised', 'warn'), lbl('out_of_month', 'warn')] }));
  check('unit: one with another warning does not',
    !onlyOutOfMonth({ labels: [lbl('possible_duplicate', 'warn'), lbl('out_of_month', 'warn')] }));
  // Transfers leave their accounts for one section of their own.
  const A = { account: { id: 1 } }, B = { account: { id: 2 } }, C = { account: { id: 3 } };
  const t = (id) => ({ id, kind: 'transfer' }), sp = (id) => ({ id, kind: 'spend' });
  const split = splitTransfers([{ entry: A, rows: [sp(1), t(2), sp(3)] }, { entry: B, rows: [t(4), t(5)] }, { entry: C, rows: [sp(6)] }]);
  const ids = (list) => list.map((s) => s.entry.account.id + ':' + s.rows.map((r) => r.id).join('.')).join(' ');
  check('unit: splitTransfers keeps each account its own rows, in order', ids(split.sections) === '1:1.3 3:6', ids(split.sections));
  check('unit: and gathers the transfers by account, in account order', ids(split.transfers) === '1:2 2:4.5', ids(split.transfers));
  check('unit: an account of only transfers has no section of its own', !split.sections.some((s) => s.entry === B));
  const empty = splitTransfers([{ entry: A, rows: [] }]);
  check('unit: nothing in, nothing out', empty.sections.length === 0 && empty.transfers.length === 0, JSON.stringify(empty));
  // The dates Fetch from bank offers: from the 1st of the month before ('min')
  // to the month's last day or today, whichever comes first ('max'). It starts
  // on the 1st and ends on the last Friday, or on 'max' if that is sooner.
  const w = (m, y, mo, d) => JSON.stringify(fetchWindow(m, new Date(y, mo - 1, d, 15, 0)));
  check('unit: a past month starts on its 1st and ends on its last Friday',
    w('2026-10', 2026, 12, 1) === '{"min":"2026-09-01","from":"2026-10-01","to":"2026-10-30","max":"2026-10-31"}', w('2026-10', 2026, 12, 1));
  check('unit: this month ends today', w('2026-12', 2026, 12, 14) === '{"min":"2026-11-01","from":"2026-12-01","to":"2026-12-14","max":"2026-12-14"}', w('2026-12', 2026, 12, 14));
  check('unit: a month not started yet starts today, not after its end',
    w('2026-12', 2026, 11, 27) === '{"min":"2026-11-01","from":"2026-11-27","to":"2026-11-27","max":"2026-11-27"}', w('2026-12', 2026, 11, 27));
  check('unit: January can reach back to December', w('2027-01', 2027, 3, 2) === '{"min":"2026-12-01","from":"2027-01-01","to":"2027-01-29","max":"2027-01-31"}', w('2027-01', 2027, 3, 2));
  // With the month's period: the end is its 'to', or today if that is sooner.
  const pw = (y, mo, d) => JSON.stringify(fetchWindow('2026-12', new Date(y, mo - 1, d, 15, 0), { from: '2026-11-28', to: '2026-12-25' }));
  check("unit: the period's end still ahead, the end is today", pw(2026, 12, 3) === '{"min":"2026-11-01","from":"2026-11-28","to":"2026-12-03","max":"2026-12-03"}', pw(2026, 12, 3));
  check("unit: the period's end past, the end is the period's", pw(2026, 12, 28) === '{"min":"2026-11-01","from":"2026-11-28","to":"2026-12-25","max":"2026-12-28"}', pw(2026, 12, 28));
}

// A step that throws ends the run as one failed check, so the checks before
// it are still reported rather than lost behind the exception.
window.__runTests = async () => {
  try { await runSuite(); }
  catch (err) { check('the suite runs to the end', false, err && err.stack ? err.stack : String(err)); }
  return results;
};

async function runSuite() {
  unitTests();

  /* ---- 1. one drop zone for every statement ------------------------- */
  await mount();
  check('the sheet is a dialog named for the upload', !!document.querySelector('[role="dialog"][aria-label="Upload transactions"]'), text());
  check('one drop zone, not one per account', document.querySelectorAll('[data-upload-box]').length === 1 && !document.querySelector('[data-account-zone]') && document.querySelectorAll('input[type="file"]').length === 1, document.querySelectorAll('[data-upload-box]').length + '');
  check('it takes several files', box() && box().querySelector('input[type="file"][multiple]'), box() && box().innerHTML.slice(0, 300));
  check('and invites them', box() && /Drop CSV statements here, or/.test(box().textContent) && /Choose files/.test(box().textContent), box() && box().textContent);
  check('Review waits for a file', buttonNamed('Review') && buttonNamed('Review').disabled, '');
  const target = () => box() && box().querySelector('.upload-drop');
  if (target()) target().dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true }));
  await settle();
  check('a file held over the box lights it', target() && target().classList.contains('is-over'));
  if (target()) target().dispatchEvent(new DragEvent('dragleave', { bubbles: true }));
  await settle();
  check('and it goes out when the file leaves', target() && !target().classList.contains('is-over'));

  /* ---- held files: listed in the box, not sent yet ------------------ */
  await choose([['main-oct.csv', 'acct:1'], 'joint-oct.csv']);
  await drop([['travel-oct.csv', 'nothing to say']]);
  check('chosen and dropped files are held in the box', heldNames().join() === 'main-oct.csv,joint-oct.csv,travel-oct.csv', heldNames().join());
  check('nothing is sent while they are held', server.calls.added.length === 0 && server.calls.guesses.length === 0, JSON.stringify(server.calls));
  check('Review is ready with a file held', buttonNamed('Review') && !buttonNamed('Review').disabled, '');
  check('the foot says how many are waiting', /3 files to add/.test(text()), text().slice(0, 400));
  await press(byLabel('Remove travel-oct.csv'), 'Remove travel-oct.csv');
  check('removing a held file just lets it go', heldNames().join() === 'main-oct.csv,joint-oct.csv' && server.calls.removed.length === 0, heldNames().join());

  /* ---- 2. Review asks which account each is for, in one dialog ------ */
  const line = (name) => dialog() && dialog().querySelector('[data-assign-file="' + name + '"]');
  const accountSel = (name) => byLabel('Account for ' + name);
  const addBtn = () => dialog() && [...dialog().querySelectorAll('button')].find((b) => /Add and review/.test(b.textContent));
  const cancelBtn = () => dialog() && [...dialog().querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel');
  await press(buttonNamed('Review'), 'Review, with files held');
  check('opens one dialog over the sheet', document.querySelectorAll('.modal[role="dialog"]').length === 1 && !document.querySelector('[data-review]'), text().slice(0, 300));
  check('one line per held file', dialog() && [...dialog().querySelectorAll('[data-assign-file]')].map((l) => l.getAttribute('data-assign-file')).join() === 'main-oct.csv,joint-oct.csv', dialog() && dialog().textContent);
  check('each file is read for a guess', server.calls.guesses.join('|') === 'acct:1|Date,Description,Value\\n', JSON.stringify(server.calls.guesses));
  check('each line offers every account, in display order', accountSel('joint-oct.csv') && [...accountSel('joint-oct.csv').options].filter((o) => o.value).map((o) => o.textContent).join() === 'Main,Joint,Travel', accountSel('joint-oct.csv') && accountSel('joint-oct.csv').textContent);
  check('a file that names its account starts on it', accountSel('main-oct.csv') && accountSel('main-oct.csv').value === '1', accountSel('main-oct.csv') && accountSel('main-oct.csv').value);
  check('one with no clear answer starts empty', accountSel('joint-oct.csv') && accountSel('joint-oct.csv').value === '', accountSel('joint-oct.csv') && accountSel('joint-oct.csv').value);
  check('and the dialog waits until every file has an account', addBtn() && addBtn().disabled);
  // Escape belongs to the dialog while it is open, not the sheet behind it.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  check('Escape closes the dialog and keeps the sheet', !dialog() && closed === 0 && !!box(), 'closed ' + closed);
  check('keeping the held files, unsent', heldNames().join() === 'main-oct.csv,joint-oct.csv' && server.calls.added.length === 0, heldNames().join());
  await press(buttonNamed('Review'), 'Review again');
  await press(cancelBtn(), 'Cancel');
  check('Cancel closes it the same way', !dialog() && heldNames().length === 2 && server.calls.added.length === 0);

  /* ---- a refusal is said on its file's line ------------------------- */
  await press(byLabel('Remove main-oct.csv'), 'Remove main-oct.csv');
  await press(byLabel('Remove joint-oct.csv'), 'Remove joint-oct.csv');
  await choose([['someone-else.csv', 'acct:1 other-account']]);
  await press(buttonNamed('Review'), 'Review, with the wrong statement');
  await press(addBtn(), 'Add and review (the wrong statement)');
  check('the refusal is on that file, in the backend words', line('someone-else.csv') && /This is the statement for ••1234, not Main\./.test(line('someone-else.csv').textContent), dialog() && dialog().textContent);
  check('and the dialog stays open on it', !!dialog() && !document.querySelector('[data-review]'));
  await press(cancelBtn(), 'Cancel the refused file');
  check('cancelled, the refused file is still held', heldNames().join() === 'someone-else.csv', heldNames().join());
  await press(byLabel('Remove someone-else.csv'), 'Remove someone-else.csv');
  check('and can be let go', heldNames().length === 0 && buttonNamed('Review').disabled, heldNames().join());

  /* ---- 3. needs_bank sets the bank up on the file's line, then retries */
  server.calls.added = [];
  await choose([['main-oct.csv', 'acct:1'], 'joint-sep.csv', 'revolut-jan.csv']);
  await press(buttonNamed('Review'), 'Review, three files');
  if (accountSel('joint-sep.csv')) await setValue(accountSel('joint-sep.csv'), '2');
  check('one still without an account keeps the dialog waiting', addBtn() && addBtn().disabled);
  if (accountSel('revolut-jan.csv')) await setValue(accountSel('revolut-jan.csv'), '3');
  check('every file with an account, it can go', addBtn() && !addBtn().disabled);
  await press(addBtn(), 'Add and review');
  check('each file is sent for its account, in order', server.calls.added.map((a) => a.filename + ':' + a.accountId).join() === 'main-oct.csv:1,joint-sep.csv:2,revolut-jan.csv:3', JSON.stringify(server.calls.added.map((a) => [a.filename, a.accountId])));
  check('a file that went in leaves the dialog', !!dialog() && !line('main-oct.csv'), dialog() && dialog().textContent);
  const bankSel = byLabel('Bank for Joint');
  check("needs_bank opens the bank setup on that file's line", bankSel && line('joint-sep.csv').contains(bankSel), dialog() && dialog().textContent);
  check('and on every file that needs one, at once', byLabel('Bank for Travel') && line('revolut-jan.csv').contains(byLabel('Bank for Travel')));
  check('no matching bank yet, so it offers a new one', bankSel && bankSel.value === 'new', bankSel && bankSel.value);
  check('the existing banks are offered too', bankSel && [...bankSel.options].some((o) => o.textContent === 'Lloyds'));
  const fmtSel = byLabel('Statement format for Joint');
  check('the format is pre-selected from the file', fmtSel && fmtSel.value === 'natwest', fmtSel && fmtSel.value);
  const nameIn = line('joint-sep.csv') && line('joint-sep.csv').querySelector('[aria-label="Name of the new bank"]');
  check('the new bank is named after the format to start with', nameIn && nameIn.value === 'NatWest', nameIn && nameIn.value);
  check('no product to pick for NatWest', !byLabel('Revolut account for Joint'));
  if (nameIn) await setValue(nameIn, 'NatWest Joint');
  const useBank = (name) => line(name) && [...line(name).querySelectorAll('button')].find((b) => /Use this bank/.test(b.textContent));
  await press(useBank('joint-sep.csv'), 'Use this bank (Joint)');
  check('creates the named bank with the chosen format', JSON.stringify(server.calls.bankCreate) === '[["NatWest Joint","natwest"]]', JSON.stringify(server.calls.bankCreate));
  check('points the account at it', JSON.stringify(server.calls.setBank) === '[[2,2,null]]', JSON.stringify(server.calls.setBank));
  check('and sends the file again', server.calls.added.filter((a) => a.filename === 'joint-sep.csv').length === 2, JSON.stringify(server.calls.added.map((a) => a.filename)));
  check('which then leaves the dialog', !line('joint-sep.csv') && !!dialog(), dialog() && dialog().textContent);

  // Revolut: the product is chosen as well.
  const prodSel = byLabel('Revolut account for Travel');
  check('a Revolut file asks which of its products this account is', prodSel && ['Current', 'Savings'].every((p) => [...prodSel.options].some((o) => o.value === p)), line('revolut-jan.csv') && line('revolut-jan.csv').textContent);
  check('with the format pre-selected as Revolut', byLabel('Statement format for Travel') && byLabel('Statement format for Travel').value === 'revolut');
  if (prodSel) await setValue(prodSel, 'Savings');
  await press(useBank('revolut-jan.csv'), 'Use this bank (Revolut)');
  check('sets the product with the bank', JSON.stringify(server.calls.setBank[1]) === '[3,3,"Savings"]', JSON.stringify(server.calls.setBank));
  check('with nothing left, the dialog closes and the sheet goes to Review', !dialog() && !!document.querySelector('[data-review]') && !box(), text().slice(0, 300));

  /* ---- 4. back to files: the batch is in the box, with its accounts -- */
  check('Back to files returns to the box', !!buttonNamed('Back to files'));
  await press(buttonNamed('Back to files'), 'Back to files');
  const batchLine = (name) => box() && [...box().querySelectorAll('[data-batch-file]')].find((l) => l.textContent.includes(name));
  check('the files in the upload are listed in the box', box() && box().querySelectorAll('[data-batch-file]').length === 3 && heldNames().length === 0, box() && box().textContent);
  check('each with its account and row count', batchLine('main-oct.csv') && /Main/.test(batchLine('main-oct.csv').textContent) && /3 rows/.test(batchLine('main-oct.csv').textContent)
    && batchLine('joint-sep.csv') && /Joint/.test(batchLine('joint-sep.csv').textContent)
    && batchLine('revolut-jan.csv') && /Travel/.test(batchLine('revolut-jan.csv').textContent), box() && box().textContent);
  check('the foot counts them as ready', /3 files ready to review/.test(text()), text().slice(0, 400));
  await press(byLabel('Remove revolut-jan.csv'), 'Remove revolut-jan.csv');
  check('removing one goes through the bridge', server.calls.removed.length === 1 && !batchLine('revolut-jan.csv'), JSON.stringify(server.calls.removed));

  // A file already in the upload is refused on its line.
  await choose([['main-oct.csv', 'acct:1']]);
  check('a held file sits beside the batch', heldNames().join() === 'main-oct.csv' && box() && box().querySelectorAll('[data-batch-file]').length === 2, box() && box().textContent);
  await press(buttonNamed('Review'), 'Review, a repeat');
  await press(addBtn(), 'Add and review (a repeat)');
  check('a repeat file is refused on its own line', line('main-oct.csv') && /That file is already in this upload\./.test(line('main-oct.csv').textContent), dialog() && dialog().textContent);
  await press(cancelBtn(), 'Cancel the repeat');
  await press(box() && box().querySelector('[data-held-file] button'), 'Remove the held repeat');

  /* ---- 5. Review with only the batch goes straight there ------------- */
  const guessesBefore = server.calls.guesses.length;
  check('Review is ready with only the batch', buttonNamed('Review') && !buttonNamed('Review').disabled);
  await press(buttonNamed('Review'), 'Review, nothing held');
  check('no dialog, straight to the review', !dialog() && !!document.querySelector('[data-review]') && server.calls.guesses.length === guessesBefore, text().slice(0, 300));

  /* ---- 6. a pending upload with rows reopens on Review --------------- */
  server.files = [
    { id: 201, accountId: 1, filename: 'main-oct.csv', rowCount: 8 },
    { id: 202, accountId: 2, filename: 'joint-oct.csv', rowCount: 5 },
  ];
  server.rows = reviewRows();
  await mount();
  check('reopens on Review', !!document.querySelector('[data-review]') && !box(), text().slice(0, 300));
  const sections = () => [...document.querySelectorAll('[data-account-section]')];
  const section = (id) => document.querySelector('[data-account-section="' + id + '"]');
  check('one merged list, a section per account with rows', sections().map((x) => x.getAttribute('data-account-section')).join(',') === '1,2', sections().length + '');
  const sep = (id) => section(id) && section(id).querySelector('[data-account-separator]');
  check('a separator names the account and its bank', sep(1) && /Main/.test(sep(1).textContent) && /Lloyds/.test(sep(1).textContent), sep(1) && sep(1).textContent);
  check('with a quiet row count, its transfers left out', sep(1) && /8 rows/.test(sep(1).textContent) && sep(2) && /7 rows/.test(sep(2).textContent), (sep(1) && sep(1).textContent) + ' / ' + (sep(2) && sep(2).textContent));
  check('the second account names its bank too', sep(2) && /Joint/.test(sep(2).textContent) && /NatWest Joint/.test(sep(2).textContent), sep(2) && sep(2).textContent);
  const rowEl = (id) => document.querySelector('[data-row-id="' + id + '"]');
  const tickOf12 = () => rowEl(12) && rowEl(12).querySelector('input[type="checkbox"]');
  check('a row shows its date, name and amount', rowEl(1) && /3 Oct/.test(rowEl(1).textContent) && rowEl(1).querySelector('input[aria-label="Name for Tesco"]') && rowEl(1).textContent.includes('−£42.10'), rowEl(1) && rowEl(1).textContent);

  /* ---- 4b. transfers sit in their own section, at the foot ----------- */
  const transfers = () => document.querySelector('[data-transfers]');
  const transfersFold = () => transfers() && transfers().querySelector('button[data-transfers-fold]');
  const transfersGroup = (id) => transfers() && transfers().querySelector('[data-transfers-account="' + id + '"]');
  const openTransfers = async () => { if (transfersFold() && transfersFold().getAttribute('aria-expanded') !== 'true') await press(transfersFold(), 'the Transfers disclosure'); };
  check('one Transfers section, inside the list', document.querySelectorAll('[data-transfers]').length === 1 && document.querySelector('.upload-list').contains(transfers()), String(document.querySelectorAll('[data-transfers]').length));
  check('after every account section', transfers() && sections().every((x) => x.compareDocumentPosition(transfers()) & Node.DOCUMENT_POSITION_FOLLOWING));
  check('no transfer is left among its account rows', ![12, 17].some((id) => sections().some((x) => x.querySelector('[data-row-id="' + id + '"]'))), sections().map((x) => x.textContent).join(' / '));
  check('an account of only transfers draws no section', !section(3), sections().length + '');
  check('the section is a disclosure with its count', transfersFold() && transfersFold().textContent.trim() === '3 transfers', transfersFold() && transfersFold().textContent);
  check('closed by default', transfersFold() && transfersFold().getAttribute('aria-expanded') === 'false' && ![12, 17, 18].some((id) => rowEl(id)), transfers() && transfers().innerHTML.slice(0, 300));
  await press(transfersFold(), 'the Transfers disclosure');
  check('opening it shows every transfer', transfersFold().getAttribute('aria-expanded') === 'true' && [12, 17, 18].every((id) => transfers().contains(rowEl(id))), transfers().textContent);
  check('each under the account it came from', transfersGroup(1) && transfersGroup(1).contains(rowEl(17)) && /Main/.test(transfersGroup(1).querySelector('[data-transfers-account-name]').textContent)
    && transfersGroup(2) && transfersGroup(2).contains(rowEl(12)) && /Joint/.test(transfersGroup(2).querySelector('[data-transfers-account-name]').textContent)
    && transfersGroup(3) && transfersGroup(3).contains(rowEl(18)) && /Travel/.test(transfersGroup(3).querySelector('[data-transfers-account-name]').textContent), transfers().textContent);
  check('the accounts in their own order', [...transfers().querySelectorAll('[data-transfers-account]')].map((g) => g.getAttribute('data-transfers-account')).join() === '1,2,3');
  check('a transfer row is drawn as before, its tick and menu there', tickOf12() && !tickOf12().checked && rowEl(12).querySelector('button[data-row-menu]'), rowEl(12) && rowEl(12).outerHTML.slice(0, 300));
  await press(transfersFold(), 'the Transfers disclosure again');
  check('and it closes again', transfersFold().getAttribute('aria-expanded') === 'false' && ![12, 17, 18].some((id) => rowEl(id)));

  /* ---- 5. label chips, coloured by severity -------------------------- */
  const chips = (id) => (rowEl(id) ? [...rowEl(id).querySelectorAll('.upload-chip')] : []);
  check('a warn label is an amber chip with its text', chips(4).length === 1 && chips(4)[0].classList.contains('is-warn') && chips(4)[0].textContent === 'Check category', chips(4).map((c) => c.className + ':' + c.textContent).join());
  check('a block label is an ember chip', chips(2).length === 1 && chips(2)[0].classList.contains('is-block') && chips(2)[0].textContent === 'Already imported', chips(2).map((c) => c.className).join());
  await openTransfers();
  check('an info label is a neutral chip', chips(12).length === 1 && chips(12)[0].classList.contains('is-info') && chips(12)[0].textContent === 'Transfer', chips(12).map((c) => c.className).join());
  check('an ok row has no chip', chips(1).length === 0, chips(1).length + '');
  check('a row with no category wears an amber chip, not an ember one', chips(14).length === 1 && chips(14)[0].classList.contains('is-warn') && chips(14)[0].textContent === 'No category', chips(14).map((c) => c.className).join());
  check('a row that could not be read carries its reason on the chip', chips(10)[0] && chips(10)[0].title === 'The amount "x" is not a number.', chips(10)[0] && chips(10)[0].title);

  /* ---- 6. blocked rows sink and are inert ---------------------------- */
  const order = (id) => [...section(id).querySelectorAll('[data-row-id]')].map((r) => Number(r.getAttribute('data-row-id')));
  const sunk = (id, blockedIds) => {
    const o = order(id);
    const firstBlocked = Math.min(...blockedIds.map((b) => o.indexOf(b)));
    return blockedIds.every((b) => o.includes(b)) && o.slice(firstBlocked).every((r) => blockedIds.includes(r));
  };
  check('a blocked row sinks to the bottom of its section', sunk(1, [2]), order(1).join());
  check('in every section', sunk(2, [9, 10]), order(2).join());
  check('and otherwise keeps the statement order', order(2).slice(0, 3).join() === '11,13,14', order(2).join());
  check('a blocked row is dimmed', rowEl(2).classList.contains('is-blocked'));
  check('its tick cannot be ticked', rowEl(2).querySelector('input[type="checkbox"]').disabled && !rowEl(2).querySelector('input[type="checkbox"]').checked);
  check('nor its category changed', rowEl(2).querySelector('select').disabled);
  check('a row blocked only for want of a category stays where it is', order(2).join() === '11,13,14,15,16,9,10', order(2).join());
  check('not dimmed, its category still to be picked', rowEl(14) && !rowEl(14).classList.contains('is-blocked') && !rowEl(14).querySelector('select').disabled, rowEl(14) && rowEl(14).className);
  check('but not tickable until it has one', rowEl(14) && rowEl(14).querySelector('input[type="checkbox"]').disabled);
  check('an unblocked row stays live', !rowEl(1).classList.contains('is-blocked') && !rowEl(1).querySelector('input[type="checkbox"]').disabled);

  /* ---- 7. filter chips across every account ------------------------- */
  const filter = (key) => document.querySelector('[data-filter="' + key + '"]');
  check('a filter chip per label, with its count', filter('possible_duplicate') && filter('possible_duplicate').textContent === 'Possible duplicate · 1', filter('possible_duplicate') && filter('possible_duplicate').textContent);
  check('counted across every account', filter('out_of_month') && filter('out_of_month').textContent === 'Outside this month · 3' && filter('transfer') && /· 3$/.test(filter('transfer').textContent), filter('out_of_month') && filter('out_of_month').textContent);
  check('the filter row sits above the list', (() => { const f = document.querySelector('[data-filters]'); const l = document.querySelector('[data-account-section]'); return f && l && (f.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING); })());
  check('no chip for ok', !filter('ok'));
  await press(filter('possible_duplicate'), 'the Possible duplicate filter');
  const visibleRows = () => [...document.querySelectorAll('[data-row-id]')].map((r) => Number(r.getAttribute('data-row-id')));
  check('filtering keeps only the rows carrying that label', visibleRows().join() === '8', visibleRows().join());
  check('the chip says it is on', filter('possible_duplicate').getAttribute('aria-pressed') === 'true');
  check('a section with nothing left drops out', !section(2), sections().length + '');
  check('and with no transfer found, there is no Transfers section', !transfers());
  await press(filter('transfer'), 'the Transfer filter');
  check('filtering for transfers shows them in their section, open', !sections().length && transfersFold() && transfersFold().getAttribute('aria-expanded') === 'true'
    && transfersFold().textContent.trim() === '3 transfers' && visibleRows().join() === '17,12,18', visibleRows().join() + ' / ' + (transfers() && transfers().innerHTML.slice(0, 300)));
  await press(transfersFold(), 'the Transfers disclosure, under a filter');
  check('which still closes on a click', transfersFold().getAttribute('aria-expanded') === 'false' && visibleRows().length === 0, visibleRows().join());
  await press(filter('transfer'), 'the Transfer filter again');
  check('clearing the filter leaves the section closed again', transfersFold() && transfersFold().getAttribute('aria-expanded') === 'false' && !rowEl(12), transfersFold() && transfersFold().outerHTML);
  await press(filter('not_in_month'), 'the Not in this month filter');
  check('another label filters across accounts too', visibleRows().join() === '11', visibleRows().join());
  await press(filter('not_in_month'), 'the Not in this month filter again');
  check('pressing it again shows everything', visibleRows().length >= 10 && !!section(2), visibleRows().join());

  /* ---- 8. rows outside the month fold away -------------------------- */
  const fold = (id) => section(id) && section(id).querySelector('[data-out-of-month]');
  check('rows whose only warning is the month fold under a disclosure', fold(1) && fold(1).textContent.includes('3 rows outside this month'), fold(1) && fold(1).textContent);
  check('closed by default', fold(1) && fold(1).getAttribute('aria-expanded') === 'false' && ![5, 6, 7].some((id) => rowEl(id)), visibleRows().join());
  check('the rest of the section is still there', [1, 3, 4, 8, 2].every((id) => rowEl(id)), visibleRows().join());
  check('a section with none has no disclosure', !fold(2));
  await press(fold(1), 'the outside-this-month disclosure');
  check('opening it shows them', fold(1).getAttribute('aria-expanded') === 'true' && [5, 6, 7].every((id) => rowEl(id)), visibleRows().join());
  await press(fold(1), 'the disclosure again');
  check('and it closes again', ![5, 6, 7].some((id) => rowEl(id)), visibleRows().join());
  await press(filter('out_of_month'), 'the Outside this month filter');
  check('filtering for them shows them without the fold', !fold(1) && visibleRows().join() === '5,6,7', visibleRows().join());
  await press(filter('out_of_month'), 'the Outside this month filter again');

  /* ---- 9. decisions go through importUpdateRow ---------------------- */
  const lastUpdate = () => JSON.stringify(server.calls.updates[server.calls.updates.length - 1]);
  let reads = server.calls.reviews;
  const nameField = rowEl(1).querySelector('input[aria-label="Name for Tesco"]');
  await setValue(nameField, 'Tesco Extra');
  nameField.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  await settle();
  check('renaming a row sends its name', lastUpdate() === '[1,{"name":"Tesco Extra"}]', lastUpdate());
  check('and the review is read again', server.calls.reviews > reads, server.calls.reviews + ' vs ' + reads);
  check('the row shows the new name', !!rowEl(1).querySelector('input[aria-label="Name for Tesco Extra"]'), rowEl(1).outerHTML.slice(0, 200));

  // A note sits on a line under the row, opened from the row's actions.
  const noteField = (name) => document.querySelector('input[aria-label="Note on ' + name + '"]');
  check('a row has no note line until asked', !noteField('Tesco Extra'));
  await press(byLabel('Add a note to Tesco Extra'), 'Note on Tesco Extra');
  check('Note opens a field under the row', !!noteField('Tesco Extra'));
  await setValue(noteField('Tesco Extra'), 'Weekly shop, for both');
  noteField('Tesco Extra').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  await settle();
  check('writing a note sends it', lastUpdate() === '[1,{"note":"Weekly shop, for both"}]', lastUpdate());
  check('and a written note stays on show', noteField('Tesco Extra') && noteField('Tesco Extra').value === 'Weekly shop, for both');
  await openTransfers();
  check('a transfer takes no note', byLabel('Add a note to To savings') && byLabel('Add a note to To savings').disabled);
  check('nor does a row that cannot be imported', byLabel('Add a note to Pending') && byLabel('Add a note to Pending').disabled);

  await setValue(rowEl(4).querySelector('select'), '11');
  check('picking a category sends it', lastUpdate() === '[4,{"categoryId":11}]', lastUpdate());
  check('the picker groups by group, this month first', (() => {
    const groups = [...rowEl(4).querySelectorAll('optgroup')].map((g) => g.label);
    return groups.join('|') === 'Food|Car|Other · not this month';
  })(), [...rowEl(4).querySelectorAll('optgroup')].map((g) => g.label).join('|'));

  await press(rowEl(4).querySelector('input[type="checkbox"]'), 'the tick on Shell');
  check('ticking a row sends it', lastUpdate() === '[4,{"included":true}]', lastUpdate());
  check('and the tick follows the server', rowEl(4).querySelector('input[type="checkbox"]').checked);

  // Every row ends in two buttons: the note, and a menu of its other options.
  const menuBtn = (id) => rowEl(id) && rowEl(id).querySelector('button[data-row-menu]');
  const openMenu = () => document.querySelector('.upload-row-menu');
  const optionsOf = async (id) => {
    await press(menuBtn(id), 'the menu on row ' + id);
    const open = document.querySelectorAll('.upload-row-menu');
    check('one menu open, for row ' + id, open.length === 1 && menuBtn(id).getAttribute('aria-expanded') === 'true', String(open.length));
    return openMenu();
  };
  const pickOption = async (id, attr, name) => { const m = await optionsOf(id); await press(m && m.querySelector('button[' + attr + ']'), name); };
  const hasOption = async (id, attr) => {
    const m = await optionsOf(id);
    const there = !!(m && m.querySelector('button[' + attr + ']'));
    if (m) m.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    return there;
  };
  check('every row ends in a note and a menu', [...document.querySelectorAll('.upload-row')].every((r) => {
    const b = [...r.querySelectorAll('.upload-actions > button')];
    return b.length === 2 && /^Add a note to /.test(b[0].getAttribute('aria-label')) && b[1].hasAttribute('data-row-menu');
  }), [...document.querySelectorAll('.upload-row .upload-actions')].map((a) => a.children.length).join());
  check('no option sits on the row itself', !document.querySelector('.upload-row button[data-transfer], .upload-row button[data-refund-of], .upload-row button[data-same]'));
  let menu = await optionsOf(1);
  check('the menu opens above the sheet, named for its row', menu && menu.getAttribute('aria-label') === 'Options for Tesco Extra' && menuBtn(1).getAttribute('aria-expanded') === 'true');
  check('it has Transfer, off for spending', menu && menu.querySelector('button[data-transfer]') && menu.querySelector('button[data-transfer]').getAttribute('aria-pressed') === 'false');
  menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  check('Escape closes the menu, not the sheet', !openMenu() && !!rowEl(1));
  await pickOption(1, 'data-transfer', 'Transfer on Tesco Extra');
  check('marking a transfer sends the kind', lastUpdate() === '[1,{"kind":"transfer"}]', lastUpdate());
  check('and the menu closes', !openMenu());
  check('the row leaves its account for the Transfers section', !section(1).contains(rowEl(1)) && transfersFold() && transfersFold().textContent.trim() === '4 transfers', transfersFold() && transfersFold().textContent);
  await openTransfers();
  check('under its account there', transfersGroup(1) && transfersGroup(1).contains(rowEl(1)), transfers() && transfers().textContent);
  menu = await optionsOf(1);
  check('the menu shows it on', menu && menu.querySelector('button[data-transfer]').getAttribute('aria-pressed') === 'true');
  await press(menu && menu.querySelector('button[data-transfer]'), 'Transfer on Tesco Extra again');
  check('and back to spending', lastUpdate() === '[1,{"kind":"spend"}]', lastUpdate());
  check('which puts it back in its account section', section(1).contains(rowEl(1)) && !transfers().contains(rowEl(1)) && transfersFold().textContent.trim() === '3 transfers', transfersFold().textContent);

  // Ticking a transfer imports it as a spend, unless transfers are locked.
  const tickOf = (id) => rowEl(id) && rowEl(id).querySelector('input[type="checkbox"]');
  const lockBtn = () => document.querySelector('button[data-lock-transfers]');
  check('a transfer starts unticked, and can be ticked', tickOf(12) && !tickOf(12).checked && !tickOf(12).disabled);
  await press(tickOf(12), 'the tick on To savings');
  check('ticking a transfer makes it a spend, ticked', lastUpdate() === '[12,{"kind":"spend","included":true}]', lastUpdate());
  check('and back among its account rows', section(2).contains(rowEl(12)) && !transfers().contains(rowEl(12)));
  await pickOption(12, 'data-transfer', 'Transfer on To savings, again');
  check('the Transfers section stays open as rows come and go', transfersFold().getAttribute('aria-expanded') === 'true' && transfers().contains(rowEl(12)));
  check('a switch on the review locks transfers, off at first', lockBtn() && lockBtn().getAttribute('aria-pressed') === 'false', lockBtn() && lockBtn().outerHTML);
  await press(lockBtn(), 'Lock transfers');
  check('turning it on is saved as a setting', JSON.stringify((server.calls.settings || []).at(-1)) === '{"lockTransfers":true}', JSON.stringify(server.calls.settings));
  check('and shows it on', lockBtn().getAttribute('aria-pressed') === 'true');
  check('a locked transfer cannot be ticked', tickOf(12).disabled && !tickOf(12).checked);
  check('a spend still can', !tickOf(1).disabled);
  await press(lockBtn(), 'Lock transfers off');
  check('and off again', JSON.stringify(server.calls.settings.at(-1)) === '{"lockTransfers":false}' && !tickOf(12).disabled, JSON.stringify(server.calls.settings));

  /* ---- 10. "Same as existing entry" ---------------------------------- */
  check('only a row with candidates offers Same as existing', await hasOption(8, 'data-same') && !(await hasOption(1, 'data-same')) && !(await hasOption(3, 'data-same')));
  await pickOption(8, 'data-same', 'Same as existing on Sainsburys');
  const cands = document.querySelector('[data-candidates-for="8"]');
  check('it lists the candidate entries with date, amount, name and category', cands && ['4 Oct', '−£12.34', 'Sainsburys big shop', 'Groceries'].every((t) => cands.textContent.includes(t)), cands && cands.textContent);
  await press(byLabel('Match to Sainsburys big shop'), 'Match to Sainsburys big shop');
  check('choosing one links the row to that entry', lastUpdate() === '[8,{"linkedEntryId":900}]', lastUpdate());
  check('the row shows as matched', rowEl(8).classList.contains('is-linked') && /Same as Sainsburys big shop/.test(rowEl(8).textContent), rowEl(8).textContent);
  check('the candidate list closes', !document.querySelector('[data-candidates-for="8"]'));
  check('a matched row cannot also be ticked', rowEl(8).querySelector('input[type="checkbox"]').disabled);
  check('nor take a note: its entry keeps its own', byLabel('Add a note to Sainsburys').disabled);
  check('its menu has only Unlink', await (async () => { const m = await optionsOf(8); const ok = m && [...m.querySelectorAll('button')].map((x) => x.getAttribute('aria-label') || x.textContent).join() === 'Unlink Sainsburys'; return ok; })());
  await press(byLabel('Unlink Sainsburys'), 'Unlink Sainsburys');
  check('unlinking clears the match', lastUpdate() === '[8,{"linkedEntryId":null}]', lastUpdate());
  check('and the row is unmatched again', !rowEl(8).classList.contains('is-linked'), rowEl(8).className);

  /* ---- 10b. money in: refunds and money back ------------------------- */
  check('money in shows its amount with a plus', rowEl(15).textContent.includes('+£10.00') && rowEl(16).textContent.includes('+£3.00'), rowEl(15).textContent);
  check("a refund has no category picker, but names its purchase's line", !rowEl(15).querySelector('select') && rowEl(15).querySelector('.upload-destination').textContent === 'Fuel', rowEl(15).innerHTML.slice(0, 300));
  check('a refund says what it is a refund of, with no button or Refund chip', rowEl(15).querySelector('[data-refund-for]') && rowEl(15).querySelector('[data-refund-for]').textContent === 'Refund of Shell, 5 Oct' && !rowEl(15).querySelector('[data-refund-for] button') && !chips(15).some((c) => c.textContent === 'Refund'), rowEl(15).textContent);
  check("the purchase shares the row's tail with the actions, so it can run up to them", (() => { const t = rowEl(15) && rowEl(15).querySelector('.upload-tail'); return t && t.querySelector('[data-refund-for]') && t.querySelector('.upload-actions'); })());
  check('a row without a refund keeps its own actions cell', !rowEl(16).querySelector('.upload-tail') && rowEl(16).querySelector(':scope > .upload-actions'));
  const amountOf = (id) => rowEl(id) && rowEl(id).querySelector('.upload-amount');
  check('money in is green, money out is not', amountOf(15) && amountOf(15).classList.contains('is-in') && amountOf(16).classList.contains('is-in') && !amountOf(1).classList.contains('is-in'), [1, 15, 16].map((id) => amountOf(id) && amountOf(id).className).join());
  check('money-in chips are green, whatever their severity', chips(16)[0] && chips(16)[0].classList.contains('is-in'), chips(15).concat(chips(16)).map((c) => c.className + ':' + c.textContent).join());
  check('money in with no purchase shows nothing where the category goes, flagged Money in', rowEl(16).querySelector('.upload-destination').textContent === '' && chips(16).map((c) => c.textContent).join() === 'Money in', rowEl(16).textContent);
  check('all money in has Refund of…, and no Same as existing', await hasOption(15, 'data-refund-of') && await hasOption(16, 'data-refund-of') && !(await hasOption(1, 'data-refund-of')) && !(await hasOption(15, 'data-same')));
  check('a refund takes a note (it is an entry); money back does not', !byLabel('Add a note to Shell refund').disabled && byLabel('Add a note to Cashback').disabled);
  await pickOption(15, 'data-refund-of', 'Refund of… on Shell refund');
  const refundCands = () => document.querySelector('[data-refund-candidates-for="15"]');
  check('it lists the purchases it could be', refundCands() && ['Shell', 'Jacket', 'Fuel', 'Gifts'].every((t) => refundCands().textContent.includes(t)), refundCands() && refundCands().textContent);
  check('the one in use is marked, not offered', refundCands() && /In use/.test(refundCands().textContent) && !byLabel('A refund of Shell, 5 Oct'));
  check("an earlier month's purchase says its refund is money back", refundCands() && refundCands().textContent.includes('Sep · money back'), refundCands() && refundCands().textContent);
  await press(byLabel('A refund of Jacket, 20 Sep'), 'A refund of Jacket');
  check('choosing a purchase sends it', lastUpdate() === '[15,{"refundOf":{"entryId":950}}]', lastUpdate());
  check('and the list closes', !refundCands());
  await pickOption(15, 'data-refund-of', 'Refund of… again');
  await press(buttonNamed('No purchase'), 'No purchase');
  check('No purchase sends none', lastUpdate() === '[15,{"refundOf":"none"}]', lastUpdate());

  // Any purchase can be chosen, found by searching.
  const waitSearch = async () => { await new Promise((r) => setTimeout(r, 300)); await settle(); };
  await pickOption(16, 'data-refund-of', 'Refund of… on Cashback, which matched no shop');
  await waitSearch();
  const cashCands = () => document.querySelector('[data-refund-candidates-for="16"]');
  const search = () => cashCands() && cashCands().querySelector('input[aria-label="Find a purchase"]');
  check('it opens with a search for any purchase', !!search(), cashCands() && cashCands().innerHTML.slice(0, 300));
  check('listing recent purchases from any shop', cashCands() && ['Rent share', 'Shell', 'Jacket'].every((t) => cashCands().textContent.includes(t)), cashCands() && cashCands().textContent);
  await setValue(search(), 'rent');
  await waitSearch();
  check('typing searches', JSON.stringify((server.calls.refundQueries || []).at(-1)) === '[16,"rent"]', JSON.stringify(server.calls.refundQueries));
  check('and lists what matches', cashCands() && cashCands().textContent.includes('Rent share') && !cashCands().textContent.includes('Jacket'), cashCands() ? cashCands().textContent : 'no tray; open menu: ' + !!openMenu() + '; row: ' + (rowEl(16) && rowEl(16).outerHTML.slice(0, 200)));
  await press(byLabel('A refund of Rent share, 1 Oct'), 'A refund of Rent share');
  check('choosing one sends it', lastUpdate() === '[16,{"refundOf":{"entryId":960}}]', lastUpdate());
  check('and the list closes', !cashCands());
  await pickOption(15, 'data-refund-of', 'Refund of… on Shell refund');
  await waitSearch();
  const shellCands = document.querySelector('[data-refund-candidates-for="15"]');
  check('a purchase already suggested is not listed twice', shellCands && (shellCands.textContent.match(/Jacket/g) || []).length === 1, shellCands && shellCands.textContent);
  await press(menuBtn(15), 'the menu button, closing the open tray');
  check('the menu button closes an open tray', !document.querySelector('[data-refund-candidates-for="15"]') && !openMenu());

  /* ---- 11. the footer: summary and the over-plan line ---------------- */
  const confirmBtn = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Confirm');
  const summary = () => document.querySelector('[data-confirm-summary]');
  const overLine = () => document.querySelector('[data-over-plan]');
  check('a button labelled exactly Confirm', !!confirmBtn());
  check('with a quiet summary of what it will do', summary() && summary().textContent.includes('4 entries · £105.10'), summary() && summary().textContent);
  check('counting the unticked rows that will teach the classifier', summary() && summary().textContent.endsWith('· 1 to learn from'), summary() && summary().textContent);
  check('and the refunds it will write', summary() && summary().textContent.includes('· 1 refund · £10.00'), summary() && summary().textContent);
  check('the over-plan line lists what goes over, worst first', overLine() && overLine().textContent === 'Over plan after import: Groceries +£52.10, Gifts +£25.00, Eating out +£8.00', overLine() && overLine().textContent);
  await press(rowEl(4).querySelector('input[type="checkbox"]'), 'the tick on Shell (off)');
  check('it follows a tick', overLine() && overLine().textContent === 'Over plan after import: Gifts +£25.00, Groceries +£22.10, Eating out +£8.00', overLine() && overLine().textContent);
  check('and so does the summary', summary() && summary().textContent.includes('3 entries · £75.10'), summary() && summary().textContent);

  /* ---- discarding the upload, with a confirmation -------------------- */
  await press(buttonNamed('Discard'), 'Discard');
  check('Discard asks first', dialog() && /discard/i.test(dialog().textContent), dialog() ? dialog().textContent : 'no dialog');
  check('nothing discarded yet', server.calls.discard.length === 0);
  await press(dialog() && [...dialog().querySelectorAll('button')].find((b) => /Cancel/.test(b.textContent)), 'Cancel');
  check('cancelling keeps the review', !dialog() && !!document.querySelector('[data-review]') && server.calls.discard.length === 0);
  await press(buttonNamed('Discard'), 'Discard again');
  await press(dialog() && [...dialog().querySelectorAll('button')].find((b) => /Discard upload/.test(b.textContent)), 'Discard upload');
  check('confirming discards the pending upload', JSON.stringify(server.calls.discard) === '[7]', JSON.stringify(server.calls.discard));
  check('and goes back to an empty box', !!box() && !document.querySelector('[data-review]') && !/main-oct/.test(text()), text().slice(0, 300));

  /* ---- 12. Confirm imports and refreshes the month ------------------- */
  server.batch = { id: 8, status: 'pending', createdAt: '2026-10-18 10:00:00' };
  server.files = [
    { id: 201, accountId: 1, filename: 'main-oct.csv', rowCount: 8 },
    { id: 202, accountId: 2, filename: 'joint-oct.csv', rowCount: 5 },
  ];
  server.rows = reviewRows();
  await mount();
  const monthLoads = server.calls.getMonth;
  await press(confirmBtn(), 'Confirm');
  check('Confirm imports the pending upload', JSON.stringify(server.calls.confirm) === '[8]', JSON.stringify(server.calls.confirm));
  check('the month is read again so the entries appear', server.calls.getMonth > monthLoads, server.calls.getMonth + ' vs ' + monthLoads);
  check('a toast says what was imported', /3 entries/.test(toastText()) && toastText().includes('£75.10') && /1 matched/.test(toastText()) && /1 new plan line/.test(toastText()), toastText());
  check('and the sheet closes', closed === 1, 'closed ' + closed);

  /* ---- 13. previous imports, with Undo ------------------------------- */
  await mount();
  const prev = () => document.querySelector('[data-previous-imports]');
  check('this month imports are listed at the foot of the sheet', prev() && prev().textContent.includes('18 Oct') && prev().textContent.includes('main-oct.csv') && prev().textContent.includes('joint-oct.csv') && /3 entries/.test(prev().textContent), prev() && prev().textContent);
  check('below the box', prev() && box() && (box().compareDocumentPosition(prev()) & Node.DOCUMENT_POSITION_FOLLOWING));
  const loadsBeforeUndo = server.calls.getMonth;
  await press(byLabel('Undo the import of 18 Oct'), 'Undo the import');
  check('Undo asks first', dialog() && /undo/i.test(dialog().textContent) && /3 entries/.test(dialog().textContent), dialog() ? dialog().textContent : 'no dialog');
  check('nothing undone yet', server.calls.undo.length === 0);
  await press(dialog() && [...dialog().querySelectorAll('button')].find((b) => /Undo import/.test(b.textContent)), 'Undo import');
  check('confirming undoes that import', JSON.stringify(server.calls.undo) === '[8]', JSON.stringify(server.calls.undo));
  check('the month is read again', server.calls.getMonth > loadsBeforeUndo);
  check('the upload is back in progress, on Review', !!document.querySelector('[data-review]') && !!document.querySelector('[data-row-id="1"]'), text().slice(0, 300));
  check('and it leaves the list of previous imports', !prev() || !prev().textContent.includes('main-oct.csv'), prev() && prev().textContent);

  /* ---- 14. the empty state is for an upload with nothing at all ------- */
  const empty = () => document.querySelector('[data-review] .empty');
  server.rows = reviewRows().filter((r) => r.kind === 'transfer');
  await mount();
  check('an upload of only transfers shows them, not the empty state', !empty() && transfers() && !sections().length && transfersFold().textContent.trim() === '3 transfers', text().slice(0, 300));
  server.rows = [];
  await mount();
  await press(buttonNamed('Review'), 'Review, with no rows');
  check('with nothing at all, the empty state', empty() && /None of these files had a transaction/.test(empty().textContent) && !transfers(), text().slice(0, 300));

  /* ---- 15. Fetch from bank: the start date and the accounts ---------- */
  server.batch = null; server.files = []; server.rows = [];
  server.bankStatus = { encryptionAvailable: true, hasKey: true, accounts: [
    { key: 'b1/a1', label: 'Example Bank Everyday ••1234', currency: 'GBP', linkedAccountId: 1 },
    { key: 'b1/a2', label: 'Example Bank Saver', currency: 'GBP', linkedAccountId: 2 },
    { key: 'b2/a9', label: 'Other Bank Spare', currency: 'GBP', linkedAccountId: null },
  ] };
  await mount();
  const fetchBox = () => document.querySelector('[data-bank-fetch]');
  // Each date is a button that shows it as "1 Oct", over a hidden native
  // date input that holds the value and opens the calendar.
  const dateIn = (label) => document.querySelector('[data-date-pick="' + label + '"]');
  const dateBtn = (label) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || '').startsWith(label + ' '));
  const startIn = () => dateIn('Fetch from');
  const tickFor = (label) => byLabel('Fetch ' + label);
  const fetchBtn = () => fetchBox() && [...fetchBox().querySelectorAll('button')].find((b) => /Fetch/.test(b.textContent));
  check('the fetch section is there with a linked account', !!fetchBox(), text().slice(0, 300));
  check('the start holds a hidden date input', startIn() && startIn().type === 'date' && startIn().getAttribute('aria-hidden') === 'true', startIn() && startIn().outerHTML);
  check('it starts on the 1st of the month', startIn() && startIn().value === '2026-10-01', startIn() && startIn().value);
  check('shown as day and short month, as the rest of Month Budget', dateBtn('Fetch from') && dateBtn('Fetch from').textContent.trim() === '1 Oct',
    dateBtn('Fetch from') && dateBtn('Fetch from').outerHTML);
  check('the button names the date it holds', dateBtn('Fetch from') && dateBtn('Fetch from').getAttribute('aria-label') === 'Fetch from 1 Oct');
  check('it can reach back to the 1st of the month before', startIn() && startIn().min === '2026-09-01', startIn() && startIn().min);
  check('and no later than the end', startIn() && startIn().max === '2026-10-30', startIn() && startIn().max);
  const endIn = () => dateIn('Fetch to');
  check('the end is a date too, starting on the last Friday', endIn() && endIn().type === 'date' && endIn().value === '2026-10-30', endIn() && endIn().outerHTML);
  check('shown as "30 Oct"', dateBtn('Fetch to') && dateBtn('Fetch to').textContent.trim() === '30 Oct', dateBtn('Fetch to') && dateBtn('Fetch to').outerHTML);
  // The accounts are in a dropdown of tickboxes, opened from its button.
  const pick = () => fetchBox() && fetchBox().querySelector('[data-bank-pick]');
  const ticks = () => [...document.querySelectorAll('.upload-bank-menu input[type="checkbox"]')];
  check('the accounts are behind a dropdown, all of them chosen', pick() && /All accounts/.test(pick().textContent) && ticks().length === 0, pick() && pick().outerHTML);
  await press(pick(), 'the accounts dropdown');
  check('a tickbox per linked bank account, by its label',
    tickFor('Example Bank Everyday ••1234') && tickFor('Example Bank Saver') && !tickFor('Other Bank Spare')
    && ticks().length === 2, document.body.innerHTML.slice(0, 200));
  check('all ticked to start with', tickFor('Example Bank Everyday ••1234') && tickFor('Example Bank Everyday ••1234').checked && tickFor('Example Bank Saver').checked);
  await press(tickFor('Example Bank Saver'), 'the Saver tickbox');
  check('unticking leaves it unticked', tickFor('Example Bank Saver') && !tickFor('Example Bank Saver').checked);
  check('the dropdown says how many are chosen', pick() && /Example Bank Everyday/.test(pick().textContent), pick() && pick().textContent);
  await setValue(startIn(), '2026-09-15');
  check('the start can be changed', startIn() && startIn().value === '2026-09-15', startIn() && startIn().value);
  check('and the button shows the new date', dateBtn('Fetch from') && dateBtn('Fetch from').textContent.trim() === '15 Sep', dateBtn('Fetch from') && dateBtn('Fetch from').outerHTML);
  await press(fetchBtn(), 'Fetch from bank');
  check('only the ticked account is fetched, from the chosen start',
    JSON.stringify(server.calls.fetched) === '[[1,1,"2026-09-15","2026-10-30",["b1/a1"]]]', JSON.stringify(server.calls.fetched));
  await press(tickFor('Example Bank Everyday ••1234'), 'the Everyday tickbox');
  check('with none ticked, Fetch waits', fetchBtn() && fetchBtn().disabled, fetchBtn() && fetchBtn().outerHTML);
  const rangeHint = () => fetchBox() && fetchBox().querySelector('[data-bank-range]');
  await press(tickFor('Example Bank Everyday ••1234'), 'the Everyday tickbox again');
  check('no range hint while the start is in range', !rangeHint(), rangeHint() && rangeHint().outerHTML);
  await setValue(startIn(), '2026-08-31');
  check('a start before the range: Fetch waits', fetchBtn() && fetchBtn().disabled, fetchBtn() && fetchBtn().outerHTML);
  check('and says the dates it takes', rangeHint() && /1 Sep/.test(rangeHint().textContent) && /31 Oct/.test(rangeHint().textContent), fetchBox() && fetchBox().textContent);
  check('the date is marked invalid', dateBtn('Fetch from') && dateBtn('Fetch from').getAttribute('aria-invalid') === 'true', dateBtn('Fetch from') && dateBtn('Fetch from').outerHTML);
  await setValue(startIn(), '2026-10-01');
  check('back in range, the hint goes and Fetch is ready', !rangeHint() && fetchBtn() && !fetchBtn().disabled, fetchBox() && fetchBox().textContent);

  /* ---- 15b. the end date: today, or the month's own end if that is past */
  // December counts 28 Nov to 25 Dec. On 3 Dec its end is still ahead, so the
  // fetch ends today; on 28 Dec it is past, so the fetch ends on it. No day
  // after today can be picked either way, and the start can't pass the end.
  const DEC = { month: '2026-12', period: { from: '2026-11-28', to: '2026-12-25' } };
  server.calls.fetched = [];
  await mount({ ...DEC, today: new Date(2026, 11, 3, 15, 0) });
  check('the month still running: the end starts on today', endIn() && endIn().value === '2026-12-03'
    && dateBtn('Fetch to') && dateBtn('Fetch to').textContent.trim() === '3 Dec', endIn() && endIn().outerHTML);
  check('the month still running: no day after today can be picked', endIn() && endIn().max === '2026-12-03', endIn() && endIn().max);
  check("the start begins on the month's own first day", startIn() && startIn().value === '2026-11-28'
    && dateBtn('Fetch from') && dateBtn('Fetch from').textContent.trim() === '28 Nov', startIn() && startIn().outerHTML);
  check('the start can be no later than the end', startIn() && startIn().max === '2026-12-03', startIn() && startIn().max);
  await press(fetchBtn(), 'Fetch from bank, December');
  const fetchedDates = () => JSON.stringify(server.calls.fetched.map((c) => [c[1], c[2], c[3]]));
  check('what is fetched is what is shown', fetchedDates() === '[[1,"2026-11-28","2026-12-03"],[2,"2026-11-28","2026-12-03"]]', fetchedDates());
  await mount({ ...DEC, today: new Date(2026, 11, 28, 15, 0) });
  check("the month's end past: the end starts on it", endIn() && endIn().value === '2026-12-25'
    && dateBtn('Fetch to') && dateBtn('Fetch to').textContent.trim() === '25 Dec', endIn() && endIn().outerHTML);
  check("the month's end past: days up to today can be picked, none after", endIn() && endIn().max === '2026-12-28', endIn() && endIn().max);
  await setValue(endIn(), '2026-12-10');
  check('an earlier end holds the start back to it', startIn() && startIn().max === '2026-12-10' && endIn().min === '2026-11-28',
    startIn() && startIn().outerHTML);
  check('and the end shows the day picked', dateBtn('Fetch to') && dateBtn('Fetch to').textContent.trim() === '10 Dec', dateBtn('Fetch to') && dateBtn('Fetch to').outerHTML);
  await mount();

  /* ---- 16. statements above Fetch from bank, one column -------------- */
  // The page links the app's real stylesheet and the window is 1280 wide,
  // so these read layout, not class names.
  const statements = () => box() && box().querySelector('[data-upload-statements]');
  const bankSide = () => box() && box().querySelector('[data-bank-side]');
  const rect = (el) => el.getBoundingClientRect();
  const stacked = () => {
    const l = statements(), r = bankSide();
    if (!l || !r) return null;
    return { st: rect(l), bank: rect(r), w: rect(box()) };
  };
  let g = stacked();
  check('the fetch and the statements are both in the box', !!g, box() && box().innerHTML.slice(0, 400));
  if (g) {
    check('the statements are above the fetch, in one column',
      g.st.bottom <= g.bank.top + 1 && Math.abs(g.bank.left - g.st.left) < 2, JSON.stringify({ bank: g.bank, st: g.st }));
    const or = box().querySelector('.upload-or');
    check('an "or" sits between them', or && /^or$/.test(or.textContent.trim()) && rect(or).top >= g.st.bottom - 1 && rect(or).bottom <= g.bank.top + 1,
      or ? JSON.stringify(rect(or)) : 'no .upload-or');
    check('both are as wide as the box', g.st.width > g.w.width * 0.8 && g.bank.width > g.w.width * 0.8, g.st.width + ' / ' + g.bank.width + ' of ' + g.w.width);
    check('the drop zone is in the statements section', statements().contains(box().querySelector('.upload-drop')));
    check('the fetch is in the other', bankSide().contains(fetchBox()) && !statements().contains(fetchBox()));
    check('the fetch section is headed Fetch from bank', /Fetch from bank/.test((bankSide().querySelector('.eyebrow') || {}).textContent || ''), bankSide().textContent);
  }
  check('linked, the fetch column is not marked disabled', bankSide() && !bankSide().classList.contains('is-disabled') && !bankSide().querySelector('[data-bank-none]'), bankSide() && bankSide().outerHTML.slice(0, 300));

  // Files in the upload sit across the whole box, over both sections.
  await choose(['wide-list.csv']);
  const list = box() && box().querySelector('.upload-files');
  check('the file list spans the box, above the sections', list && statements() && !statements().contains(list) && rect(list).bottom <= rect(statements()).top + 1
    && rect(list).width > rect(box()).width * 0.8, list && JSON.stringify(rect(list)));

  // A refusal still shows, across the box under the sections.
  server.fetchRefusal = 'The bank has no transactions for that period.';
  await press(fetchBtn(), 'Fetch from bank, refused');
  server.fetchRefusal = null;
  const err = box() && box().querySelector('.upload-box-error');
  check('the refusal is shown under both sections', err && /no transactions/.test(err.textContent) && bankSide()
    && rect(err).top >= rect(bankSide()).bottom - 1 && !bankSide().contains(err), err ? err.outerHTML : text().slice(0, 300));

  // No linked account: the column is still there, greyed, under the
  // statements, and says what to do in Settings: connect a bank when there is
  // no connection, link an account when there is one.
  const noneLinked = async (status, why, says) => {
    server.bankStatus = status;
    await mount();
    const side = bankSide();
    check(why + ': the fetch column is still there', !!side && !!fetchBox(), text().slice(0, 300));
    if (!side) return;
    check(why + ': its Fetch button is disabled', fetchBtn() && fetchBtn().disabled, fetchBtn() && fetchBtn().outerHTML);
    const hint = side.querySelector('[data-bank-none]');
    check(why + ': it says what to do in Settings', hint && says.test(hint.textContent), hint ? hint.textContent : side.textContent);
    const st = statements();
    check(why + ': the statements come first', st && rect(st).bottom <= rect(side).top + 1, st && JSON.stringify({ st: rect(st), bank: rect(side) }));
    check(why + ': its dates are disabled too', dateBtn('Fetch from') && dateBtn('Fetch from').disabled && dateBtn('Fetch to') && dateBtn('Fetch to').disabled);
    check(why + ': it is styled as disabled', side.classList.contains('is-disabled')
      && parseFloat(getComputedStyle(side.querySelector('.upload-bank-when')).opacity) < 1, side.className);
    check(why + ': the hint itself is not greyed out', hint && parseFloat(getComputedStyle(hint).opacity) === 1);
    check(why + ': nothing to tick', side.querySelectorAll('input[type="checkbox"]').length === 0);
    check(why + ': the disabled button points at the hint', hint && hint.id && fetchBtn()
      && (fetchBtn().getAttribute('aria-describedby') || '').split(' ').includes(hint.id), fetchBtn() && fetchBtn().outerHTML);
  };
  const CONNECT = /^Connect a bank in Settings to fetch from it\.$/;
  const LINK = /^No bank account is linked\. Link one in Settings, under Bank connection\.$/;
  await noneLinked({ encryptionAvailable: true, hasKey: false, accounts: [] }, 'no key', CONNECT);
  await noneLinked({ encryptionAvailable: true, hasKey: true, accounts: [
    { key: 'b2/a9', label: 'Other Bank Spare', currency: 'GBP', linkedAccountId: null },
  ] }, 'a key with nothing linked', LINK);
  // A link to an account deleted since is stale: there is nothing to fetch into.
  await noneLinked({ encryptionAvailable: true, hasKey: true, accounts: [
    { key: 'b2/a9', label: 'Other Bank Spare', currency: 'GBP', linkedAccountId: 99 },
  ] }, 'linked to an account that is gone', LINK);

  // A status that cannot be read (a corrupt key file) still shows the column, greyed.
  server.bankStatusError = 'The saved bank connection could not be read.';
  await noneLinked(null, 'the status refused', CONNECT);
  server.bankStatusError = null;

  // While the status loads, the fetch section is already there: no jump when it is read.
  let release;
  server.bankStatusGate = new Promise((r) => { release = r; });
  server.bankStatus = { encryptionAvailable: true, hasKey: true, accounts: [
    { key: 'b1/a1', label: 'Example Bank Everyday ••1234', currency: 'GBP', linkedAccountId: 1 },
  ] };
  await mount();
  g = stacked();
  check('while the status loads, the fetch is already under the statements', !!g && g.st.bottom <= g.bank.top + 1,
    box() && box().innerHTML.slice(0, 300));
  server.bankStatusGate = null;
  release();
  await settle();
  check('and once it is read, the fetch is ready', fetchBtn() && !fetchBtn().disabled && bankSide() && !bankSide().classList.contains('is-disabled'),
    bankSide() && bankSide().outerHTML.slice(0, 300));

  // One live link and one stale: enabled, with a tickbox for the live one only.
  server.bankStatus = { encryptionAvailable: true, hasKey: true, accounts: [
    { key: 'b1/a1', label: 'Example Bank Everyday ••1234', currency: 'GBP', linkedAccountId: 1 },
    { key: 'b2/a9', label: 'Other Bank Spare', currency: 'GBP', linkedAccountId: 99 },
  ] };
  await mount();
  check('a live and a stale link: the column is enabled', bankSide() && !bankSide().classList.contains('is-disabled') && fetchBtn() && !fetchBtn().disabled,
    bankSide() && bankSide().outerHTML.slice(0, 300));
  await press(fetchBox().querySelector('[data-bank-pick]'), 'the accounts dropdown');
  check('with one tickbox, for the live link', document.querySelectorAll('.upload-bank-menu input[type="checkbox"]').length === 1
    && tickFor('Example Bank Everyday ••1234') && !tickFor('Other Bank Spare'), fetchBox() && fetchBox().textContent);
  check('linked, the button has no hint to point at', fetchBtn() && !fetchBtn().hasAttribute('aria-describedby'), fetchBtn() && fetchBtn().outerHTML);
  server.bankStatus = null;
}

// Run after the window is zoomed past the narrowest breakpoint: still one column.
window.__narrowTests = async () => {
  results.length = 0;
  try {
    server.bankStatus = { encryptionAvailable: true, hasKey: true, accounts: [
      { key: 'b1/a1', label: 'Example Bank Everyday ••1234', currency: 'GBP', linkedAccountId: 1 },
    ] };
    await mount();
    const l = box() && box().querySelector('[data-upload-statements]');
    const r = box() && box().querySelector('[data-bank-side]');
    check('narrow: both sections are there', !!l && !!r);
    if (l && r) {
      const a = l.getBoundingClientRect(), b = r.getBoundingClientRect();
      check('narrow: the window is narrow', innerWidth < 1024, String(innerWidth));
      check('narrow: the statements are still above the fetch', a.bottom <= b.top + 1 && Math.abs(a.left - b.left) < 2, JSON.stringify({ a, b, vw: innerWidth }));
    }
  } catch (err) { check('the narrow suite runs to the end', false, err && err.stack ? err.stack : String(err)); }
  return results;
};
`;

app.whenReady().then(async () => {
  let win = null;
  let code = 0;
  try {
    fs.mkdirSync(outDir, { recursive: true });
    await esbuild.build({
      stdin: { contents: PAGE_SUITE, resolveDir: root, loader: 'jsx', sourcefile: 'suite.jsx' },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'chrome120',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"development"' },
      outfile: path.join(outDir, 'suite.js'),
    });
    fs.writeFileSync(
      path.join(outDir, 'index.html'),
      // The app's real stylesheet, so the layout checks read real boxes.
      `<!DOCTYPE html><html data-theme="slate"><head><meta charset="utf-8"><link rel="stylesheet" href="${require('url').pathToFileURL(path.join(root, 'renderer/app.css')).href}"></head>` +
        '<body><div id="root"></div><script src="suite.js"></script></body></html>',
      'utf8'
    );

    win = new BrowserWindow({ show: false, width: 1280, height: 900, useContentSize: true, webPreferences: { contextIsolation: false, sandbox: false } });
    const pageErrors = [];
    win.webContents.on('console-message', (...args) => {
      // Electron 41 passes an event object; older builds pass positional args.
      const e = args[0];
      const level = typeof e === 'object' && e ? e.level : args[1];
      const message = typeof e === 'object' && e ? e.message : args[2];
      if (level === 'error' || level === 3) pageErrors.push(message);
    });
    await win.loadFile(path.join(outDir, 'index.html'));
    const results = await win.webContents.executeJavaScript('window.__runTests()');
    // A window under 1024px wide (the app reaches it through the View
    // menu's zoom), where the box's two columns stack.
    win.setContentSize(900, 900);
    await new Promise((r) => setTimeout(r, 300));
    results.push(...(await win.webContents.executeJavaScript('window.__narrowTests()')));

    assert(Array.isArray(results) && results.length > 0, 'the page suite returned nothing');
    const failed = results.filter((r) => !r.ok);
    for (const f of failed) console.error(`  FAIL ${f.name}${f.msg ? ` (${f.msg.slice(0, 400)})` : ''}`);
    assert(failed.length === 0, `${failed.length}/${results.length} upload sheet assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`UPLOAD_SHEET_OK ${results.length} assertions`);
  } catch (err) {
    console.error('UPLOAD_SHEET_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
