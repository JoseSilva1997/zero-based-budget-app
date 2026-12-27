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
     - the review is a rail of categories and a page for one of them, where a
       tick puts a transaction in it; what belongs to no category is on
       Everything else;
     - every decision (name, category, transfer, tick, "Same as existing")
       goes through importUpdateRow and the review is read again;
     - a category's figures follow every tick, Confirm imports and refreshes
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
import { confirmReceipt, fetchWindow, importOutcome, filterChoices, matchesFilters, matchesSearch, sortReview, transferLines, withinADay, willReturn } from './renderer/lib/imports.js';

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
  categoryId: 'categoryId' in o ? o.categoryId : 11, name: o.name || 'Shop', kind: o.kind || 'spend', kind0: o.kind || 'spend', labels0: o.labels || [],
  included: !!o.included, teaches: !!o.teaches, prediction: null, transferMatch: o.transferMatch || null, maybeTransfer: !!o.maybeTransfer, transferOptions: o.transferOptions || [], labels: o.labels || [], duplicates: o.duplicates || [],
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
  row(12, 2, { name: 'To savings', kind: 'transfer', transferOptions: [16], categoryId: null, amountCents: 10000, labels: [L.transfer] }),
  row(13, 2, { name: 'Florist', categoryId: 14, amountCents: 2500, included: true }),
  row(14, 2, { name: 'Mystery', maybeTransfer: true, transferOptions: [16, 8], categoryId: null, amountCents: 700, labels: [L.uncat] }),
  row(15, 2, { name: 'Shell refund', categoryId: 13, amountCents: 1000, direction: 'credit', writesAs: 'refund', included: true, labels: [L.refund],
    refund: { purchase: shellBuy, suggested: true }, refundCandidates: [shellBuy, jacketBuy] }),
  row(16, 2, { name: 'Cashback', categoryId: null, amountCents: 300, direction: 'credit', labels: [L.credit] }),
  // A transfer on Main as well as Joint's, and Travel's only row is one.
  row(17, 1, { name: 'To travel', kind: 'transfer', transferMatch: { accountName: 'Travel', on: '2026-10-06', rowId: 18 }, categoryId: null, amountCents: 20000, labels: [L.transfer] }),
  row(18, 3, { name: 'Travel top-up', kind: 'transfer', direction: 'credit', spentOn: '2026-10-06', transferMatch: { accountName: 'Main', on: '2026-10-05', rowId: 17 }, categoryId: null, amountCents: 20000, labels: [L.transfer] }),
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
      if (patch.kind === null) { next.kind = r.kind0; next.labels = r.labels0; }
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
  // Searching a long list, by name or amount.
  const found = (q) => [['Tesco 24', 3600], ['Rent', 123450], ['Cafe', 1236], ['Bad', null]].filter(([name, amountCents]) => matchesSearch({ name, amountCents }, q)).map(([n]) => n).join();
  check('unit: search finds a name', found('ten') === '' && found('tes') === 'Tesco 24', found('tes'));
  check('unit: or an amount, from its first digit', found('36') === 'Tesco 24' && found('12') === 'Rent,Cafe' && found('12.36') === 'Cafe', found('12'));
  check('unit: however the amount is written', ['1,234.50', '£1234.5', '−$1,234', '- 1234.'].every((q) => found(q) === 'Rent'), ['1,234.50', '£1234.5', '−$1,234', '- 1234.'].map(found).join('|'));
  check('unit: a number in a name still counts, and an empty search finds all', found('24') === 'Tesco 24' && found(' ').split(',').length === 4, found('24'));
  check('unit: withinADay leaves the weekend out', [['04', '05'], ['04', '07'], ['07', '05'], ['04', '06'], ['03', '07'], ['08', '10']].map(([a, b]) => withinADay('2026-09-' + a, '2026-09-' + b)).join() === 'true,true,true,false,false,false');
  const fr = [{ spentOn: '2026-10-30', amountCents: 500, account: 'A' }, { spentOn: '2026-11-01', amountCents: 90000, account: 'B' }, { spentOn: null, amountCents: 500, account: 'A' }];
  const fc = filterChoices(fr);
  check('unit: filterChoices gives every day, each amount once, each account', JSON.stringify(fc) === '{"days":["2026-10-30","2026-10-31","2026-11-01"],"amounts":[500,90000],"accounts":["A","B"]}', JSON.stringify(fc));
  const kept = (f) => fr.map((r) => +matchesFilters(r, { days: null, amounts: null, accounts: [], ...f })).join('');
  check('unit: matchesFilters needs every filter set, ends included', [kept({}), kept({ days: ['2026-10-30', '2026-10-31'] }), kept({ amounts: [500, 500] }), kept({ accounts: ['B'] }), kept({ accounts: ['B'], amounts: [500, 500] })].join() === '111,100,101,010,000');
  // Transfers, one line each.
  const half = (id, direction, account, m) => ({ id, direction, account, spentOn: '2026-10-05', amountCents: 100, name: 'x', transferMatch: m });
  const tl = transferLines([half(1, 'credit', 'B', { accountName: 'A', on: '2026-10-04', rowId: 2 }), half(2, 'debit', 'A', { accountName: 'B', on: '2026-10-05', rowId: 1 }),
    half(3, 'credit', 'B', { accountName: 'C', on: '2026-10-03', rowId: null }), half(4, 'debit', 'A', { accountName: 'B', on: null, rowId: null }), half(5, 'debit', 'A', null)]);
  check('unit: transferLines joins halves, money out first', tl.pairs.map((p) => [p.from, p.to, p.whole, p.rows.map((r) => r.id).join('+')].join()).join('|') === 'A,B,true,2+1|C,B,false,3' && tl.lone.map((r) => r.id).join() === '4,5', JSON.stringify(tl));
  // Where each row of the review belongs.
  const place = (id, o) => r({ id, direction: 'debit', spentOn: '2026-10-0' + id, ...o, decisions: { linkedEntryId: null, included: null, ...(o && o.decisions) } });
  const rv = { plan, categories, accounts: [{ account: { name: 'Main' }, rows: [
    place(1, {}), place(2, { included: false, labels: [lbl('low_confidence', 'warn')] }), place(3, { included: false, decisions: { included: false } }),
    place(4, { kind: 'transfer' }), place(5, { decisions: { linkedEntryId: 900 } }), place(6, { included: false, labels: [lbl('parse_error', 'block')] }),
    place(7, { included: false, labels: [lbl('out_of_month', 'warn')] }), place(8, { direction: 'credit', writesAs: 'money_back', categoryId: null }),
    place(9, { categoryId: 99 }),
  ] }] };
  const ids = (list) => list.map((x) => x.id).join();
  const so = sortReview(rv);
  const groc = so.cats.find((c) => c.id === 11);
  check('unit: sortReview puts each row in one place', [groc.rows, so.waiting, so.leftOut, so.transfers, so.matched, so.refused, so.outside, so.moneyBack].map(ids).join('|') === '1|2|3|4|5|6|7|8', [groc.rows, so.waiting, so.leftOut, so.transfers, so.matched, so.refused, so.outside, so.moneyBack].map(ids).join('|'));
  check('unit: an unsure guess is probable, and still waiting', ids(groc.probable) === '2', ids(groc.probable));
  check('unit: a row going to a category the review does not list still has a page', ids((so.cats.find((c) => c.id === 99) || { rows: [] }).rows) === '9');
  const af = sortReview(rv, new Set([2, 3]));
  check('unit: a row set aside waits, and is not offered back', ids(af.waiting) === '3,2' && af.leftOut.length === 0 && af.cats.find((c) => c.id === 11).probable.length === 0, ids(af.waiting));
  check('unit: what the month will have spent', groc.beforeCents === 28000 && groc.afterCents === 29000 && !groc.over, JSON.stringify(groc));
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
  const rowEl = (id) => document.querySelector('[data-row-id="' + id + '"]');
  const stop = (key) => document.querySelector('[data-category="' + key + '"]');
  const goTo = async (key) => press(stop(key), 'the category ' + key);
  const block = (title) => document.querySelector('.sort-page section[aria-label="' + title + '"]');
  const idsIn = (title) => (block(title) ? [...block(title).querySelectorAll('[data-row-id]')].map((r) => Number(r.getAttribute('data-row-id'))).join() : 'none');
  const tickOf = (id) => rowEl(id) && rowEl(id).querySelector('input[type="checkbox"]');
  const answer = (id, key) => rowEl(id) && rowEl(id).querySelector('[data-answer="' + key + '"]');
  const chips = (id) => (rowEl(id) ? [...rowEl(id).querySelectorAll('.upload-chip')] : []);
  const lastUpdate = () => JSON.stringify(server.calls.updates[server.calls.updates.length - 1]);
  const openFold = async (title) => press(block(title) && block(title).querySelector('.upload-fold'), title);
  const heading = () => (document.querySelector('.sort-page h2') || {}).textContent;
  const undoBtn = () => [...document.querySelectorAll('.sort-foot button')].find((b) => b.textContent.trim() === 'Undo');

  /* ---- 7. the rail: every category, and what is in each --------------- */
  const count = (key, tone) => { const el = stop(key).querySelector('.sort-count.' + tone); return el && el.getAttribute('aria-label'); };
  check('it opens on the first category with something in it', heading() === 'Groceries' && stop(11).getAttribute('aria-current') === 'true', heading());
  check('every category of the month is on the rail, used or not', [11, 12, 13].every((id) => stop(id)));
  check('and one the month has no line for, when something is going in it', !!stop(14));
  check('the rail counts what is in a category and what to check', count(11, 'is-sure') === '1 going in' && count(11, 'is-maybe') === '1 to check', stop(11).innerHTML);
  check('with no square for a count of nothing', count(12, 'is-sure') === '1 going in' && !count(12, 'is-maybe') && count(13, 'is-maybe') === '1 to check', stop(12).innerHTML);
  check('and says when this import takes it over plan', /Over/.test(stop(11).textContent) && /Over/.test(stop(12).textContent) && !/Over/.test(stop(13).textContent), stop(13).textContent);
  check('Everything else says how many are still to place', /5 to place/.test(stop('rest').textContent), stop('rest').textContent);

  /* ---- 8. a category's page ------------------------------------------- */
  check('it lists what is in the category, ticked', idsIn('In this category') === '1' && tickOf(1).checked, idsIn('In this category'));
  await openFold('In this category');
  check('its heading folds it away, and keeps the count', idsIn('In this category') === '' && /In this category 1/.test(block('In this category').textContent) && idsIn('Any of these?') !== '', block('In this category').textContent);
  await openFold('In this category');
  check('and brings it back', idsIn('In this category') === '1');
  check('then what is probably its', idsIn('Probably Groceries too') === '8' && !tickOf(8).checked, idsIn('Probably Groceries too'));
  check('then the rest of what is waiting, money in left out', idsIn('Any of these?').split(',').sort().join() === '11,14,4', idsIn('Any of these?'));
  check('a row shows its date, account, name and amount', ['3 Oct', 'Main', 'Tesco', '−£42.10'].every((t) => rowEl(1).textContent.includes(t)), rowEl(1).textContent);
  check('a possible duplicate says what is already there', /You already have £12.34 on 4 Oct, Sainsburys big shop/.test(rowEl(8).textContent), rowEl(8).textContent);
  check('one that is probably another category says which', /Probably Fuel/.test(rowEl(4).textContent), rowEl(4).textContent);
  const figure = () => document.querySelector('.sort-figure');
  check('the plan shows what the month will have spent', figure().textContent === '£322.10 of £300.00' && figure().classList.contains('is-over'), figure().textContent);

  let reads = server.calls.reviews;
  await press(tickOf(14), 'the tick on Mystery');
  check('ticking puts it in the category', lastUpdate() === '[14,{"categoryId":11,"included":true}]', lastUpdate());
  check('and the review is read again', server.calls.reviews > reads);
  await press(undoBtn(), 'Undo');
  check('Undo writes back what was there', lastUpdate() === '[14,{"categoryId":null,"included":null}]', lastUpdate());
  // The fake keeps a row's effective tick when told "the default".
  server.rows = server.rows.map((r) => (r.id === 14 ? row(14, 2, { name: 'Mystery', maybeTransfer: true, transferOptions: [16, 8], categoryId: null, amountCents: 700, labels: [L.uncat] }) : r));

  await press(tickOf(1), 'the tick on Tesco');
  check('unticking takes it out', lastUpdate() === '[1,{"included":false,"categoryId":null}]', lastUpdate());
  check('it waits for another category, and is not offered back as probable', idsIn('Any of these?').split(',').includes('1') && idsIn('Probably Groceries too') === '8', idsIn('Any of these?'));
  await goTo(12);
  check('so another category can take it', heading() === 'Eating out' && idsIn('Any of these?').split(',').includes('1'), idsIn('Any of these?'));
  await goTo(11);
  await press(tickOf(1), 'the tick on Tesco again');
  check('and it can go back', lastUpdate() === '[1,{"categoryId":11,"included":true}]' && idsIn('In this category') === '1', lastUpdate());

  await press(document.querySelector('[data-next]'), 'Next');
  check('Next goes on to the next category with something in it', heading() === 'Eating out', heading());
  check('and the last one is marked as looked at', !!stop(11).querySelector('svg'));
  await goTo(14);
  check('a category outside the plan says importing adds a line', /Not in this month's plan/.test(document.querySelector('.sort-page').textContent));
  check('and offers nothing more to put in it', !block('Any of these?'));

  /* ---- 9. name, note, and a row's other options ----------------------- */
  await goTo(11);
  const menuBtn = (id) => rowEl(id) && rowEl(id).querySelector('button[data-row-menu]');
  const openMenu = () => document.querySelector('.upload-row-menu');
  const option = async (id, key) => {
    await press(menuBtn(id), 'the menu on row ' + id);
    await press(openMenu() && openMenu().querySelector('[data-option="' + key + '"]'), key + ' on row ' + id);
  };
  const type = async (field, value) => {
    await setValue(field, value);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
  };
  await option(1, 'rename');
  await type(byLabel('Name for Tesco'), 'Tesco Extra');
  check('Rename sends the name', lastUpdate() === '[1,{"name":"Tesco Extra"}]' && rowEl(1).textContent.includes('Tesco Extra'), lastUpdate());
  await press(byLabel('Add a note to Tesco Extra'), 'the note on Tesco Extra');
  await type(byLabel('Note on Tesco Extra'), 'Weekly shop');
  check('a note is sent, and stays on show', lastUpdate() === '[1,{"note":"Weekly shop"}]' && !!byLabel('Note on Tesco Extra'), lastUpdate());
  await press(menuBtn(1), 'the menu on Tesco Extra');
  openMenu().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  check('Escape closes the menu, not the sheet', !openMenu() && !!rowEl(1) && closed === 0);
  await option(1, 'transfer');
  check('Transfer takes it out of the category', lastUpdate() === '[1,{"kind":"transfer"}]' && !rowEl(1), lastUpdate());
  await press(undoBtn(), 'Undo the transfer');
  server.rows = server.rows.map((r) => (r.id === 1 ? row(1, 1, { name: 'Tesco', spentOn: '2026-10-03', amountCents: 4210, included: true }) : r));
  await option(4, 'learn');
  check('Leave out, but remember sends the category unticked', lastUpdate() === '[4,{"included":false,"categoryId":11}]', lastUpdate());

  /* ---- 10. the same as an entry already there -------------------------- */
  await press(answer(8, 'same'), 'Same one on Sainsburys');
  check('Same one matches it to that entry', lastUpdate() === '[8,{"linkedEntryId":900}]' && !rowEl(8), lastUpdate());

  /* ---- 11. everything else --------------------------------------------- */
  await goTo('rest');
  check('a matched row says what it is', idsIn('Already in your budget') === '8' && /Same as Sainsburys big shop, 4 Oct/.test(rowEl(8).textContent), idsIn('Already in your budget'));
  await press(answer(8, 'unlink'), 'Unlink on Sainsburys');
  check('Unlink clears the match', lastUpdate() === '[8,{"linkedEntryId":null}]' && idsIn('Still to place').split(',').includes('8'), lastUpdate());
  check('what is left to place is here, money in too', idsIn('Still to place').split(',').sort().join() === '11,14,16,8', idsIn('Still to place'));
  check('rows left out, outside the month and refused are folded', ['Left out', 'Outside this month', "Can't be imported"].every((t) => block(t) && block(t).querySelector('.upload-fold').getAttribute('aria-expanded') === 'false'), document.querySelector('.sort-page').textContent);
  await openFold('Outside this month');
  check('rows outside the month', idsIn('Outside this month').split(',').sort().join() === '5,6,7', idsIn('Outside this month'));
  await openFold('Left out');
  check('the row left out is there, with what it will teach', idsIn('Left out') === '4', idsIn('Left out'));
  await openFold("Can't be imported");
  check('a refused row says why, and has nothing to press', chips(2)[0] && chips(2)[0].classList.contains('is-block') && !rowEl(2).querySelector('button, select, input') && rowEl(10).textContent.includes('The amount "x" is not a number.'), rowEl(2) && rowEl(2).innerHTML);
  check('transfers are not among them', !rowEl(12) && !/Transfers/.test(document.querySelector('.sort-page').textContent), document.querySelector('.sort-page').textContent);
  check('the rail counts them on their own page', stop('transfers').textContent === 'Transfers2', stop('transfers').textContent);
  await goTo('transfers');
  check('Next goes from Transfers to Everything else', document.querySelector('[data-next]').textContent.includes('Everything else'), document.querySelector('[data-next]').textContent);
  const move = (id) => document.querySelector('[data-transfer="' + id + '"]');
  check('both halves are one line, from one account to the other', document.querySelectorAll('[data-transfer]').length === 1 && /Main → Travel/.test(move(17).textContent) && /Left 5 Oct, arrived 6 Oct/.test(move(17).textContent) && move(17).textContent.includes('£200.00') && !rowEl(17) && !rowEl(18), move(17) && move(17).textContent);
  await press(move(17).querySelector('.transfer-line'), 'the transfer');
  check('its halves ask for no category, and leave Not a transfer to the line', !document.querySelector('.transfer-halves .sort-picker, .transfer-halves [data-answer]'));
  check('which opens onto the two rows', !!rowEl(17) && !!rowEl(18) && !tickOf(17) && /To Travel, arrived 6 Oct/.test(rowEl(17).textContent) && /From Main, left 5 Oct/.test(rowEl(18).textContent), move(17).textContent);
  await press(move(17).querySelector('[data-answer="split"]'), 'Not a transfer');
  check('Not a transfer frees both', JSON.stringify(server.calls.updates.slice(-2)) === '[[17,{"kind":"spend"}],[18,{"kind":"spend"}]]' && !move(17), JSON.stringify(server.calls.updates.slice(-2)));
  await press(undoBtn(), 'Undo Not a transfer');
  check('and one Undo takes back both', JSON.stringify(server.calls.updates.slice(-2).map((u) => u[0]).sort()) === '[17,18]' && server.calls.updates.slice(-2).every((u) => u[1].kind === null), JSON.stringify(server.calls.updates.slice(-2)));
  check('one with no other half is on its own', idsIn('Other half not found') === '12' && /Marked by you/.test(rowEl(12).textContent), idsIn('Other half not found'));
  check('a transfer asks for no category', !document.querySelector('.sort-page .sort-picker'));
  await press(answer(12, 'split'), 'Not a transfer');
  check('and one with no other half can be freed too', lastUpdate() === '[12,{"kind":"spend"}]' && !rowEl(12), lastUpdate());
  await press(undoBtn(), 'Undo Not a transfer on it');
  await press(answer(12, 'half'), 'Find other half');
  const halves = (id) => document.querySelector('[data-halves-for="' + id + '"]');
  check('Find other half offers what fits', halves(12) && /Cashback/.test(halves(12).textContent) && !/None of these/.test(halves(12).textContent), halves(12) && halves(12).textContent);
  await press(halves(12).querySelector('button'), 'Use Cashback');
  check('and settles both', JSON.stringify(server.calls.updates.slice(-2)) === '[[12,{"kind":"transfer"}],[16,{"kind":"transfer"}]]', JSON.stringify(server.calls.updates.slice(-2)));
  await press(undoBtn(), 'Undo the other half');
  await press(answer(12, 'split'), 'Not a transfer');
  await goTo('rest');
  check('the picker offers only what is in the plan, by group', [...rowEl(12).querySelectorAll('optgroup')].map((g) => g.label).join('|') === 'Food|Car');
  await setValue(rowEl(12).querySelector('select'), '12');
  check('a freed transfer can be given a category', lastUpdate() === '[12,{"categoryId":12,"included":true}]' && !rowEl(12), lastUpdate());
  check('only a guess at a transfer is asked about', answer(14, 'transfer') && answer(14, 'transfer').textContent === 'Transfer?' && /Looks like a transfer/.test(rowEl(14).textContent) && !answer(11, 'transfer'), rowEl(14).textContent);
  await press(answer(14, 'transfer'), 'Transfer? on Mystery');
  check('with two possible other halves it asks which', halves(14) && /Cashback/.test(halves(14).textContent) && /Sainsburys/.test(halves(14).textContent), halves(14) && halves(14).textContent);
  await press([...halves(14).querySelectorAll('button')].pop(), 'None of these');
  check('and one press makes it one', lastUpdate() === '[14,{"kind":"transfer"}]' && !rowEl(14), lastUpdate());
  await press(undoBtn(), 'Undo Transfer?');
  check('the likely category is one press', answer(11, 'guess') && answer(11, 'guess').textContent === 'Gifts?', rowEl(11).textContent);

  /* ---- 11b. money in: refunds and money back --------------------------- */
  check('money in is green, with a plus, and has no category picker', rowEl(16).querySelector('.upload-amount').classList.contains('is-in') && rowEl(16).textContent.includes('+£3.00') && !rowEl(16).querySelector('select'), rowEl(16).textContent);
  const waitSearch = async () => { await new Promise((r) => setTimeout(r, 300)); await settle(); };
  await press(answer(16, 'refund'), 'Refund of… on Cashback');
  await waitSearch();
  const cands = (id) => document.querySelector('[data-refund-candidates-for="' + id + '"]');
  check('Refund of… lists recent purchases from any shop', cands(16) && ['Rent share', 'Shell', 'Jacket'].every((t) => cands(16).textContent.includes(t)), cands(16) && cands(16).textContent);
  await setValue(cands(16).querySelector('input[aria-label="Find a purchase"]'), 'rent');
  await waitSearch();
  check('and searches them', cands(16).textContent.includes('Rent share') && !cands(16).textContent.includes('Jacket'), cands(16).textContent);
  await press(byLabel('A refund of Rent share, 1 Oct'), 'A refund of Rent share');
  check('choosing one sends it', lastUpdate() === '[16,{"refundOf":{"entryId":960},"included":null}]' && !cands(16), lastUpdate());
  await press(answer(16, 'take'), 'Money back on Cashback');
  check('Money back ticks it', lastUpdate() === '[16,{"included":true}]' && idsIn('Money back') === '16', lastUpdate());
  await press(answer(16, 'back'), 'Take out');
  check('and Take out puts it back to be placed', lastUpdate() === '[16,{"included":false}]' && idsIn('Still to place').split(',').includes('16'), lastUpdate());
  await goTo(13);
  check("a refund sits in its purchase's category", idsIn('In this category') === '15' && /Refund of Shell, 5 Oct/.test(rowEl(15).textContent), idsIn('In this category'));
  await press(menuBtn(15), 'the menu on Shell refund');
  await press(openMenu().querySelector('[data-option="refund"]'), 'Refund of… on Shell refund');
  await waitSearch();
  check('the purchase in use is marked, not offered', /In use/.test(cands(15).textContent) && !byLabel('A refund of Shell, 5 Oct') && cands(15).textContent.includes('Sep · money back'), cands(15).textContent);
  check('a purchase already suggested is not listed twice', (cands(15).textContent.match(/Jacket/g) || []).length === 1);
  await press(buttonNamed('No purchase'), 'No purchase');
  check('No purchase sends none', lastUpdate() === '[15,{"refundOf":"none","included":null}]', lastUpdate());

  /* ---- 12. the footer --------------------------------------------------- */
  server.rows = reviewRows();
  await mount();
  const confirmBtn = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Confirm');
  check('Confirm is ready', confirmBtn() && !confirmBtn().disabled);
  check('nothing can be undone yet', undoBtn().disabled);
  check('the footer stays on screen, the lists scroll', document.querySelector('.sort-foot').getBoundingClientRect().bottom <= innerHeight + 1 && document.querySelector('.sheet-body').scrollHeight <= document.querySelector('.sheet-body').clientHeight + 1);

  const resting = [...document.querySelectorAll('.sort-row .upload-actions > button:not(:disabled)')].filter((b) => !b.closest('.sort-row').matches(':hover, :focus-within'));
  check('the note and menu buttons show on a row without hovering it', resting.length > 1 && resting.every((b) => getComputedStyle(b).opacity === '1' && getComputedStyle(b).pointerEvents !== 'none'), resting.length + '');

  /* ---- 12a. searching a long list ---------------------------------------- */
  server.rows = [...reviewRows(), ...Array.from({ length: 12 }, (_, i) => row(100 + i, 1, { name: 'Shop ' + i, categoryId: null, amountCents: 5000 + i * 100, labels: [L.uncat] }))];
  await mount();
  await setValue(byLabel('Find a transaction by name or amount'), '53');
  check('a long list is searched by amount', idsIn('Any of these?') === '103', idsIn('Any of these?'));
  check('and says how many of it are left', /1 of 15/.test(block('Any of these?').textContent), block('Any of these?').textContent.slice(0, 60));

  /* ---- 12a2. filtering it ------------------------------------------------ */
  server.rows = [...reviewRows(), ...Array.from({ length: 12 }, (_, i) => row(100 + i, i < 6 ? 1 : 2, { name: 'Shop ' + i, categoryId: null, spentOn: '2026-10-' + (10 + i), amountCents: 5000 + i * 100, labels: [L.uncat] }))];
  await mount();
  const narrowed = () => idsIn('Any of these?').split(',').filter((id) => id >= 100).sort().join();
  const filterBtn = () => [...block('Any of these?').querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Filter'));
  const slide = async (name, i) => setValue(byLabel(name), String(i));
  check('the filters are closed until asked for', filterBtn() && !byLabel('Filters'));
  await press(filterBtn(), 'Filter');
  check('date and amount each have two handles', ['From date', 'To date', 'Smallest amount', 'Largest amount'].every((n) => byLabel(n) && byLabel(n).type === 'range'));
  const lastDay = Number(byLabel('To date').max);
  await slide('From date', lastDay - 3);
  check('a handle narrows by date', narrowed() === '108,109,110,111', narrowed());
  check('the slider says the range', /18 Oct – 21 Oct/.test(byLabel('Date').textContent) && byLabel('From date').getAttribute('aria-valuetext') === '18 Oct', byLabel('Date').textContent);
  await slide('To date', 0);
  check('a handle stops at the other one', narrowed() === '108' && byLabel('To date').value === byLabel('From date').value, narrowed());
  await slide('To date', lastDay);
  await slide('Largest amount', Number(byLabel('Largest amount').max) - 1);
  check('and by amount too', narrowed() === '108,109,110' && /Filter2/.test(filterBtn().textContent), narrowed());
  await press(buttonNamed('Clear filters'), 'Clear filters');
  check('Clear filters brings them all back', narrowed().split(',').length === 12 && !buttonNamed('Clear filters'), narrowed());
  const acct = () => [...byLabel('Bank account').querySelectorAll('button')];
  const inFirst = rowEl(100).textContent.includes(acct()[0].textContent) ? 0 : 1;
  await press(acct()[inFirst], 'an account');
  check('an account narrows it', narrowed() === '100,101,102,103,104,105' && acct()[inFirst].getAttribute('aria-pressed') === 'true', narrowed());
  await press(acct()[1 - inFirst], 'the other account');
  check('several can be on', narrowed().split(',').length === 12, narrowed());
  await goTo('rest');
  await press([...block('Still to place').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Filter'), 'Filter on Still to place');
  await slide('From date', Number(byLabel('To date').max) - 1);
  check('Still to place has the same filters', idsIn('Still to place').split(',').sort().join() === '110,111', idsIn('Still to place'));
  server.rows = reviewRows();
  await mount();

  /* ---- 12b. the panel's width ------------------------------------------- */
  const edge = () => document.querySelector('.sheet-edge');
  const wide = () => document.querySelector('.sheet').offsetWidth;
  const drag = async (from, to) => {
    const at = (type, x) => edge().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: 300 }));
    edge().setPointerCapture = () => {};
    at('pointerdown', from); at('pointermove', to); await settle(); at('pointerup', to); await settle();
  };
  check('it opens at its own width', wide() === 940, wide() + '');
  await drag(400, 500);
  check('dragging the left edge in narrows it', wide() === 840, wide() + '');
  await mount();
  check('and it opens at that width next time', wide() === 840, wide() + '');
  await drag(500, 1200);
  check('it stops at a width the review still fits', wide() === 720, wide() + '');
  await goTo('rest');
  check('there, a name keeps its room and the answers go under it', (() => {
    const n = rowEl(16).querySelector('.sort-name').getBoundingClientRect(), a = rowEl(16).querySelector('.sort-answers').getBoundingClientRect();
    return n.width > 150 && a.top >= n.bottom - 1;
  })(), rowEl(16).querySelector('.sort-name').offsetWidth + '');
  await drag(600, -2000);
  check('and short of covering the month', wide() === innerWidth - 56, wide() + ' of ' + innerWidth);
  edge().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  await settle();
  check('the arrow keys resize it too', wide() === innerWidth - 80, wide() + '');
  edge().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await settle();
  check('a double-click goes back to the first width', wide() === 940, wide() + '');
  await mount();
  check('which is then the one it opens at', wide() === 940 && !document.activeElement.classList.contains('sheet-edge'), wide() + '');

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

  /* ---- 13b. everything placed ------------------------------------------ */
  server.rows = [row(1, 1), row(2, 1, { name: 'Last one', categoryId: null })];
  await mount();
  await press(tickOf(1), 'the first one');
  check('nothing is said while one is waiting', /1 to place/.test(stop('rest').textContent) && !document.querySelector('.sort-done'), stop('rest').textContent);
  await press(tickOf(2), 'the last one');
  check('the last tick says so on the page', /Every transaction has a place/.test((document.querySelector('.sort-done') || {}).textContent) && /Press Confirm/.test(document.querySelector('.sort-done').textContent), document.querySelector('.sort-page').textContent);
  check('and on the rail', stop('rest').textContent === 'Everything elseAll placed' && stop('rest').classList.contains('is-done'), stop('rest').textContent);
  await goTo('rest');
  check('and on Everything else', !!document.querySelector('.sort-done'));
  await goTo(11);
  await press(tickOf(2), 'the last one again');
  check('taking one out takes it back', !document.querySelector('.sort-done') && /1 to place/.test(stop('rest').textContent), stop('rest').textContent);

  /* ---- 14. the empty state is for an upload with nothing at all ------- */
  const empty = () => document.querySelector('[data-review] .empty');
  server.rows = reviewRows().filter((r) => r.kind === 'transfer');
  await mount();
  await goTo('transfers');
  check('an upload of only transfers shows them, not the empty state', !empty() && !!move(17) && !!rowEl(12), text().slice(0, 300));
  server.rows = [];
  await mount();
  await press(buttonNamed('Review'), 'Review, with no rows');
  check('with nothing at all, the empty state', empty() && /None of these files had a transaction/.test(empty().textContent) && !stop('transfers'), text().slice(0, 300));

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
