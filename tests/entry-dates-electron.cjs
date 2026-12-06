/* ============================================================
   Entry dates test.

   A month's budget is made on the last Friday of the month before, so a
   month takes entries dated anywhere in that month as well as its own:
   November takes 1 October to 30 November, and January takes December of
   the year before. What it holds the renderer to:

     1. the date helpers in renderer/lib/dates.js and nextEntryDate in
        renderer/lib/selectors.js: an entry's full date, the range a month
        takes, clamping, stepping, typing a day, and how a date reads;
     2. the store: an entry is written with the date it was given, and an
        edit to its name, note or amount never sends a date;
     3. the entry tray and quick entry, mounted in the real store against a
        fake window.api: a date in the month before reads "30 Oct", this
        month's reads as its day, the day field keeps the entry's month,
        steps across into the month before and back, and a new entry starts
        on the latest entry's full date.

   Run with:  npx electron tests/entry-dates-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-entry-dates-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const PAGE_SUITE = /* js */ `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider, useStore } from './renderer/store.jsx';
import { GroupCard, useBudgetDrag } from './renderer/MonthGroups.jsx';
import { QuickEntrySection } from './renderer/QuickEntry.jsx';
import * as dates from './renderer/lib/dates.js';
import * as selectors from './renderer/lib/selectors.js';

const { entryDate, entryDateRange, clampEntryDate, stepEntryDate, entryDayLabel, parseEntryDay } = dates;
const { nextEntryDate } = selectors;

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

/* ---- 1. the helpers ---------------------------------------------------- */
function unitSuite() {
  eq('November takes 1 October to 30 November', entryDateRange('2026-11'), { first: '2026-10-01', last: '2026-11-30' });
  eq('January takes December of the year before', entryDateRange('2027-01'), { first: '2026-12-01', last: '2027-01-31' });
  eq('March takes all of February', entryDateRange('2028-03'), { first: '2028-02-01', last: '2028-03-31' });

  eq("an entry's date is its spent_on", entryDate({ spent_on: '2026-10-30', date: '10/30' }, '2026-11'), '2026-10-30');
  eq('a date from the month before stays in it, across the year', entryDate({ spent_on: '2026-12-31', date: '12/31' }, '2027-01'), '2026-12-31');
  eq('without spent_on, an "M/DD" in the month before reads in that month', entryDate({ date: '12/30' }, '2027-01'), '2026-12-30');
  eq('and one in this month reads in this month', entryDate({ date: '1/05' }, '2027-01'), '2027-01-05');
  eq('an existing date outside the range is read as it is', entryDate({ spent_on: '2026-09-12' }, '2026-11'), '2026-09-12');
  eq('no date at all reads as the last day of the month', entryDate({}, '2026-11'), '2026-11-30');

  eq('a date before the range clamps to its first day', clampEntryDate('2026-11', '2026-09-12'), '2026-10-01');
  eq('a date after it clamps to its last day', clampEntryDate('2026-11', '2026-12-02'), '2026-11-30');
  eq('a date inside it is left alone', clampEntryDate('2026-11', '2026-10-30'), '2026-10-30');

  eq('a step down from the 1st goes to the last day of the month before', stepEntryDate('2026-11', '2026-11-01', -1), '2026-10-31');
  eq('a step up from that comes back', stepEntryDate('2026-11', '2026-10-31', 1), '2026-11-01');
  eq('across the year too', stepEntryDate('2027-01', '2027-01-01', -1), '2026-12-31');
  eq('a step never leaves the range at the bottom', stepEntryDate('2026-11', '2026-10-01', -1), '2026-10-01');
  eq('or at the top', stepEntryDate('2026-11', '2026-11-30', 1), '2026-11-30');

  eq("this month's date reads as its day", entryDayLabel('2026-11-05', '2026-11'), '5');
  eq("the month before's reads with its month", entryDayLabel('2026-10-30', '2026-11'), '30 Oct');
  eq('across the year as well', entryDayLabel('2026-12-31', '2027-01'), '31 Dec');
  eq('with the month asked for, this month reads with its month too', entryDayLabel('2026-11-05', '2026-11', true), '5 Nov');

  const oct30 = '2026-10-30';
  eq('a typed day keeps the month the date is in', parseEntryDay('12', '2026-11', oct30), '2026-10-12');
  eq('a typed day on a date in this month stays in it', parseEntryDay('12', '2026-11', '2026-11-05'), '2026-11-12');
  eq('a typed day past the end of its month clamps to it', parseEntryDay('31', '2026-11', '2026-11-05'), '2026-11-30');
  eq('a month can be typed after the day, by name', parseEntryDay('3 nov', '2026-11', oct30), '2026-11-03');
  eq('or by number', parseEntryDay('28/10', '2026-11', '2026-11-05'), '2026-10-28');
  eq("or as the label reads, the month before's included", parseEntryDay('31 Dec', '2027-01', '2027-01-04'), '2026-12-31');
  eq('a month outside the two is refused', parseEntryDay('5 sep', '2026-11', oct30), null);
  eq('and so is something that is not a day', parseEntryDay('abc', '2026-11', oct30), null);
  eq('a day 0 clamps up to the 1st', parseEntryDay('0', '2026-11', oct30), '2026-10-01');

  const item = (actuals) => ({ actuals });
  eq('a new entry starts on the full date of the one added last', nextEntryDate(item([
    { id: 3, spent_on: '2026-11-05' }, { id: 7, spent_on: '2026-10-30' },
  ]), '2026-11'), '2026-10-30');
  eq('or on the 1st of the month when there is none', nextEntryDate(item([]), '2026-11'), '2026-11-01');
}

/* ---- 2 and 3: the store, the tray and quick entry ------------------------ */
const server = {
  nextId: 100,
  actuals: [
    // Read back in date order, so the latest-added (id 7) is the first row.
    { id: 7, amount: 20, name: 'Corner shop', note: '', date: '10/30', spent_on: '2026-10-30', kind: 'spend', refundOf: null, returns: [] },
    { id: 3, amount: 10, name: 'Bakery', note: '', date: '11/05', spent_on: '2026-11-05', kind: 'spend', refundOf: null, returns: [] },
  ],
};
const calls = { add: [], update: [] };
const sortActuals = () => server.actuals.sort((a, b) => (a.spent_on < b.spent_on ? -1 : a.spent_on > b.spent_on ? 1 : a.id - b.id));
const monthDay = (iso) => Number(iso.slice(5, 7)) + '/' + iso.slice(8);
const tree = (id) => ({
  id, month: id === 2 ? '2027-01' : '2026-11', incomes: [],
  groups: [{ id: 10, name: 'Food', isSavings: false, collapsed: false, kind: 'spend',
             items: [{ id: 500, category_id: 7, name: 'Groceries', allocated: 300, account: null,
                       actuals: id === 1 ? server.actuals.map((a) => ({ ...a })) : [] }] }],
});
window.api = {
  bootstrap: async () => ({
    settings: { currency: '$', theme: 'slate', members: [], accounts: [] },
    monthList: [{ id: 1, month: '2026-11' }, { id: 2, month: '2027-01' }],
    activeMonth: '2026-11',
  }),
  monthSetActive: async () => ({ ok: true }),
  getMonth: async (id) => tree(id),
  entrySuggestions: async () => [],
  actualAdd: async (itemId, f) => {
    calls.add.push(f);
    const a = { id: (server.nextId += 1), amount: f.amount, name: f.name, note: f.note, date: monthDay(f.spent_on), spent_on: f.spent_on, kind: 'spend', refundOf: null, returns: [] };
    if (f.spent_on.startsWith('2026-1')) { server.actuals.push(a); sortActuals(); }
    return a;
  },
  actualUpdate: async (id, patch) => {
    calls.update.push({ id, patch });
    const a = server.actuals.find((x) => x.id === id);
    if (a && patch.spent_on) { a.spent_on = patch.spent_on; a.date = monthDay(patch.spent_on); sortActuals(); }
    if (a && 'name' in patch) a.name = patch.name;
    if (a && 'amount' in patch) a.amount = patch.amount;
    return { ok: true };
  },
  actualRemove: async (id) => { server.actuals = server.actuals.filter((x) => x.id !== id); return { ok: true }; },
};

let store = null;
function Screen() {
  store = useStore();
  const drag = useBudgetDrag('2026-11', store.dispatch);
  const mo = store.state && store.state.months['2026-11'];
  if (!mo) return null;
  return createElement('div', null,
    createElement(QuickEntrySection, { mo, month: '2026-11', currency: '$', dispatch: store.dispatch }),
    createElement(GroupCard, { group: mo.groups[0], groups: mo.groups, currency: '$', dispatch: store.dispatch, month: '2026-11', accounts: [], drag }));
}

const host = () => document.getElementById('root');
const setValue = (el, v) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
// A hidden window never has focus, so focus() and blur() fire no events:
// React's onFocus and onBlur listen for focusin and focusout, sent here.
const focus = (el) => el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
const blur = (el) => el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const entryDays = () => [...host().querySelectorAll('.entry-row .minput.day')];
const entryDayOf = (name) => {
  const row = [...host().querySelectorAll('.entry-row')].find((r) => r.querySelector('.entry-name') && r.querySelector('.entry-name').value === name);
  return row && row.querySelector('.minput.day');
};
const addDay = () => host().querySelector('.entry-add-row .minput.day');
const lastUpdate = () => calls.update[calls.update.length - 1];
const typeDay = async (el, text, finish = 'Enter') => {
  focus(el); await settle();
  setValue(el, text); await settle();
  if (finish === 'Enter') key(el, 'Enter'); else blur(el);
  await settle();
};

window.__runTests = async () => {
  try { unitSuite(); } catch (err) { check('the date helpers run', false, String(err)); }

  createRoot(host()).render(createElement(StoreProvider, null, createElement(Screen)));
  await settle();
  const toggle = host().querySelector('button[aria-expanded][title="View / add spending entries"]');
  check('the item opens its tray', !!toggle);
  toggle.click();
  await settle();

  eq('a date in the month before reads with its month, this month just the day', entryDays().map((el) => el.value), ['30 Oct', '5']);
  eq('a new entry starts on the latest entry\\'s full date', addDay() && addDay().value, '30 Oct');
  const recentDays = [...host().querySelectorAll('.qe-recent-day')].map((el) => el.textContent);
  eq('add spend\\'s "recently added" reads the same way', recentDays, ['30 Oct', '5']);
  // One name for the action: Add spend, never "log".
  const qeCard = host().querySelector('.qe-card');
  const recentHead = host().querySelector('.qe-recent-head');
  eq('the list under the form is headed "Recently added"', recentHead && recentHead.textContent, 'Recently added');
  const submit = host().querySelector('.qe-card .qe-log-btn');
  eq('the submit reads "Add spend"', submit && submit.textContent.trim(), 'Add spend');
  const qeWords = [qeCard.textContent, ...[...qeCard.querySelectorAll('[aria-label],[title],[placeholder]')]
    .flatMap((el) => [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder')])].join(' | ');
  check('nothing in add spend says log, logged or quick entry', !/\\blog(s|ged)?\\b|quick entry|just logged/i.test(qeWords), qeWords);
  const qeDay = host().querySelector('.qe-card .minput.day');
  eq('quick entry starts on the latest entry\\'s full date too', qeDay && qeDay.value, '30 Oct');

  // Editing the name, note or amount never sends a date.
  const nameField = [...host().querySelectorAll('.entry-row .entry-name')].find((el) => el.value === 'Corner shop');
  focus(nameField); setValue(nameField, 'Corner shop, milk'); blur(nameField); await settle();
  eq('a name edit sends the name only', lastUpdate(), { id: 7, patch: { name: 'Corner shop, milk' } });
  const noteField = entryDayOf('Corner shop, milk').closest('.entry-row').querySelector('.entry-note');
  focus(noteField); setValue(noteField, 'for the weekend'); blur(noteField); await settle();
  eq('a note edit sends the note only', lastUpdate(), { id: 7, patch: { note: 'for the weekend' } });
  const amountField = entryDayOf('Corner shop, milk').closest('.entry-row').querySelector('input[aria-label="Amount spent"]');
  focus(amountField); await settle(); setValue(amountField, '22'); blur(amountField); await settle();
  eq('an amount edit sends the amount only', lastUpdate(), { id: 7, patch: { amount: 22 } });

  // Touching the day field and leaving it writes nothing new.
  const before = calls.update.length;
  const oct = entryDayOf('Corner shop, milk');
  focus(oct); await settle(); blur(oct); await settle();
  check('focusing and leaving a date in the month before keeps it',
    calls.update.slice(before).every((c) => !c.patch.spent_on || c.patch.spent_on === '2026-10-30'), JSON.stringify(calls.update.slice(before)));

  // Typing a day keeps the entry's month.
  await typeDay(entryDayOf('Corner shop, milk'), '12');
  eq('a day typed on a 30 Oct entry is written in October', lastUpdate(), { id: 7, patch: { spent_on: '2026-10-12' } });
  eq('and it reads with its month', entryDayOf('Corner shop, milk').value, '12 Oct');

  // Stepping down past the 1st goes into the month before, and back up.
  const bakery = entryDayOf('Bakery');
  focus(bakery); await settle();
  for (let i = 0; i < 5; i++) { key(bakery, 'ArrowDown'); await settle(); }
  eq('ArrowDown past the 1st reaches the last day of the month before', bakery.value, '31 Oct');
  key(bakery, 'ArrowUp'); await settle();
  eq('ArrowUp past it comes back', bakery.value, '1');
  key(bakery, 'ArrowDown'); await settle();
  key(bakery, 'Enter'); await settle();
  eq('Enter writes the date in the month before', lastUpdate(), { id: 3, patch: { spent_on: '2026-10-31' } });

  // The range is clamped at both ends.
  const corner = entryDayOf('Corner shop, milk');
  focus(corner); await settle();
  for (let i = 0; i < 20; i++) { key(corner, 'ArrowDown'); await settle(); }
  eq('ArrowDown stops at the 1st of the month before', corner.value, '1 Oct');
  key(corner, 'Escape'); await settle();
  await typeDay(entryDayOf('Corner shop, milk'), '30 nov');
  eq('a month typed after the day moves the entry into it', lastUpdate(), { id: 7, patch: { spent_on: '2026-11-30' } });
  const nov30 = entryDayOf('Corner shop, milk');
  focus(nov30); await settle();
  key(nov30, 'ArrowUp'); await settle();
  eq('ArrowUp stops at the last day of the month', nov30.value, '30');
  key(nov30, 'Escape'); await settle();
  const count = calls.update.length;
  await typeDay(entryDayOf('Corner shop, milk'), '5 sep', 'blur');
  check('a month outside the two is refused, and nothing is written', calls.update.length === count, JSON.stringify(calls.update.slice(count)));
  eq('the field goes back to the date it had', entryDayOf('Corner shop, milk').value, '30');

  // A new entry takes the date in its field.
  calls.add.length = 0;
  await typeDay(addDay(), '29/10', 'blur');
  const amt = host().querySelector('.entry-amount-input');
  setValue(amt, '4.50'); await settle();
  key(amt, 'Enter'); await settle();
  eq('a new entry in the month before is written in it', calls.add.map((f) => f.spent_on), ['2026-10-29']);

  // Undoing a removal puts the entry back on its own date.
  calls.add.length = 0;
  const row = entryDayOf('Bakery').closest('.entry-row');
  row.querySelector('button[title="Remove entry"]').click(); await settle();
  check('a removal offers Undo', store.toastMsg && store.toastMsg.action);
  store.toastMsg.action.onAct(); await settle();
  eq('undo writes the entry back on 31 Oct', calls.add.map((f) => f.spent_on), ['2026-10-31']);

  // January's month writes December of the year before.
  calls.add.length = 0;
  await store.dispatch({ type: 'addActual', month: '2027-01', groupId: 10, itemId: 500, amount: 5, name: 'Late shop', note: '', date: '2026-12-31' });
  eq("a date in December on January's line is written in December", calls.add.map((f) => f.spent_on), ['2026-12-31']);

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
      '<!DOCTYPE html><html><body><div id="root"></div><script src="suite.js"></script></body></html>',
      'utf8'
    );

    win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: false, sandbox: false } });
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

    assert(Array.isArray(results) && results.length > 0, 'the page suite returned nothing');
    const failed = results.filter((r) => !r.ok);
    for (const f of failed) console.error(`  FAIL ${f.name}${f.msg ? ` (${f.msg})` : ''}`);
    assert(failed.length === 0, `${failed.length}/${results.length} entry-date assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`ENTRY_DATES_OK ${results.length} assertions`);
  } catch (err) {
    console.error('ENTRY_DATES_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
