/* ============================================================
   Store month-cache test.

   Groups and categories are shared by every month, so an edit made while one
   month is open (a rename, a collapse, a move, a group reorder) changes how
   every other month reads. The store caches month trees it has visited; this
   holds it to never showing a month from a cache an edit has made stale.

   Then the rename and move of a line with history: the month's real group
   cards ask "From this month on" or "Every month" before writing, Cancel
   writes nothing and puts the name back, a line with no earlier month is
   renamed or moved without a question, and the choice reaches the bridge as
   the scope, after which the store re-reads the month.

   Mounts the real store against a fake window.api in a hidden BrowserWindow,
   like settings-categories-electron.cjs.

   Run with:  npx electron tests/store-months-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-store-months-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const PAGE_SUITE = /* js */ `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider, useStore } from './renderer/store.jsx';
import { GroupCard, useBudgetDrag } from './renderer/MonthGroups.jsx';

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

// One shared group, "Bills", with a line in both months: the server side of
// the fake keeps ONE name for it, as the database now does.
const server = { groupName: 'Bills', collapsed: false };
const tree = (id, month) => ({
  id, month, incomes: [],
  groups: [{ id: 10, name: server.groupName, isSavings: false, collapsed: server.collapsed, kind: 'spend',
             items: [{ id: id * 100, category_id: 7, name: 'Rent', allocated: 1000, account: null, actuals: [] }] }],
});
window.api = {
  bootstrap: async () => ({
    settings: { currency: '$', theme: 'obsidian', members: [], accounts: [] },
    monthList: [{ id: 1, month: '2026-09' }, { id: 2, month: '2026-10' }],
    activeMonth: '2026-10',
  }),
  monthSetActive: async () => ({ ok: true }),
  getMonth: async (id) => tree(id, id === 1 ? '2026-09' : '2026-10'),
  groupUpdate: async (id, patch) => {
    if ('name' in patch) server.groupName = patch.name;
    if ('collapsed' in patch) server.collapsed = patch.collapsed;
    return { ok: true };
  },
};

let store = null;
function Probe() { store = useStore(); return null; }
const group = (key) => store.state.months[key] && store.state.months[key].groups[0];

window.__runTests = async () => {
  const first = createRoot(document.getElementById('root'));
  first.render(createElement(StoreProvider, null, createElement(Probe)));
  await settle();

  // Visit September, so it is cached, then come back to October.
  await store.dispatch({ type: 'setActive', id: '2026-09' });
  await store.dispatch({ type: 'setActive', id: '2026-10' });
  await settle();

  await store.dispatch({ type: 'renameGroup', month: '2026-10', groupId: 10, name: 'Household' });
  await settle();
  await store.dispatch({ type: 'setActive', id: '2026-09' });
  await settle();
  check('a group renamed in October reads renamed in September', group('2026-09') && group('2026-09').name === 'Household',
    JSON.stringify(group('2026-09')) + ' cached: ' + Object.keys(store.state.months) + ' active: ' + store.state.activeMonth);

  await store.dispatch({ type: 'toggleCollapse', month: '2026-09', groupId: 10 });
  await settle();
  await store.dispatch({ type: 'setActive', id: '2026-10' });
  await settle();
  check('a collapse in September shows in October', group('2026-10') && group('2026-10').collapsed === true,
    JSON.stringify(group('2026-10')));

  // And toggling it from October now opens it, rather than "collapsing" it again.
  await store.dispatch({ type: 'toggleCollapse', month: '2026-10', groupId: 10 });
  await settle();
  check('a toggle reads the current state, not a stale one', server.collapsed === false, String(server.collapsed));

  first.unmount();
  await scopeSuite();
  return results;
};

/* ---- renaming or moving a line with history asks which months ---- */
// November is open. Lakeside and Rent have lines in earlier months; Hotel
// does not. A split gives the line a new category, as the database would.
const lines = {
  300: { id: 300, category_id: 7, name: 'Lakeside', allocated: 200, account: null, actuals: [], inEarlierMonths: true, group: 10 },
  301: { id: 301, category_id: 8, name: 'Hotel', allocated: 90, account: null, actuals: [], inEarlierMonths: false, group: 10 },
  302: { id: 302, category_id: 9, name: 'Rent', allocated: 900, account: null, actuals: [], inEarlierMonths: true, group: 10 },
};
const writes = { update: [], move: [], getMonth: 0 };
const novTree = () => ({
  id: 3, month: '2026-11', incomes: [],
  groups: [10, 20].map((gid) => ({
    id: gid, name: gid === 10 ? 'Travel' : 'Fun', isSavings: false, collapsed: false, kind: 'spend',
    items: Object.values(lines).filter((l) => l.group === gid).map(({ group, ...l }) => ({ ...l })),
  })),
});
const scopeApi = {
  bootstrap: async () => ({
    settings: { currency: '$', theme: 'obsidian', members: [], accounts: [] },
    monthList: [{ id: 1, month: '2026-09' }, { id: 2, month: '2026-10' }, { id: 3, month: '2026-11' }],
    activeMonth: '2026-11',
  }),
  monthSetActive: async () => ({ ok: true }),
  getMonth: async () => { writes.getMonth += 1; return novTree(); },
  itemUpdate: async (id, patch) => {
    writes.update.push([id, patch]);
    const l = lines[id];
    if (patch.name !== undefined) l.name = patch.name;
    if (patch.scope === 'fromMonth') { l.category_id += 100; l.inEarlierMonths = false; }
    return { ok: true };
  },
  itemMove: async (id, toGroupId, targetId, scope) => {
    writes.move.push([id, toGroupId, targetId, scope]);
    lines[id].group = toGroupId;
    if (scope === 'fromMonth') { lines[id].category_id += 100; lines[id].inEarlierMonths = false; }
    return { ok: true };
  },
};

function Board() {
  const s = useStore();
  store = s;
  const month = s.state ? s.state.activeMonth : '';
  const drag = useBudgetDrag(month, s.dispatch);
  const m = s.state && s.state.months[month];
  if (!m) return null;
  return m.groups.map((g) => createElement(GroupCard, {
    key: g.id, group: g, groups: m.groups, currency: '$', dispatch: s.dispatch, month, accounts: [], drag,
  }));
}

const host = () => document.getElementById('root');
const nameField = (value) => [...host().querySelectorAll('input[aria-label="Item name"]')].find((i) => i.value === value);
const dialog = () => document.querySelector('[role="dialog"]');
const button = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const typeInto = (input, value) => {
  input.focus();
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
// A hidden window has no focus to lose, so blur() fires nothing: send the
// event React's onBlur listens for instead.
const leave = (input) => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
const rename = async (from, to) => {
  const input = nameField(from);
  check('there is a name field holding ' + from, !!input);
  if (!input) return;
  typeInto(input, to);
  leave(input);
  await settle();
};
const click = async (el, what) => {
  check('there is something to click: ' + what, !!el);
  if (el) el.click();
  await settle();
};
const line = (id) => {
  const g = store.state.months['2026-11'].groups.flatMap((x) => x.items);
  return g.find((i) => i.id === id);
};

async function scopeSuite() {
  window.api = scopeApi;
  const root = createRoot(host());
  root.render(createElement(StoreProvider, null, createElement(Board)));
  await settle();

  // Blurring a name that did not change writes nothing and asks nothing.
  leave(nameField('Lakeside'));
  await settle();
  check('an unchanged name is not a rename', writes.update.length === 0 && !dialog(), JSON.stringify(writes.update));

  // A line with history asks first, and writes nothing until answered.
  await rename('Lakeside', 'Harbour Tickets');
  const d = dialog();
  check('renaming a line with history asks', d && d.textContent.includes('Rename in every month?'), d ? d.textContent : 'no dialog');
  check('the question names the line', d && d.textContent.includes('Lakeside'), d ? d.textContent : '');
  check('and offers both choices', !!button('From this month on') && !!button('Every month') && !!button('Cancel'));
  check('nothing is written while it asks', writes.update.length === 0, JSON.stringify(writes.update));

  // Cancel: no write, and the field shows the old name again.
  await click(button('Cancel'), 'Cancel');
  check('Cancel closes the question', !dialog());
  check('Cancel writes nothing', writes.update.length === 0, JSON.stringify(writes.update));
  check('Cancel puts the old name back in the field', !!nameField('Lakeside') && !nameField('Harbour Tickets'),
    [...host().querySelectorAll('input[aria-label="Item name"]')].map((i) => i.value).join(','));

  // From this month on: the scope reaches the bridge and the month is re-read.
  const reads = writes.getMonth;
  await rename('Lakeside', 'Harbour Tickets');
  await click(button('From this month on'), 'From this month on');
  check('From this month on sends the scope', JSON.stringify(writes.update) === JSON.stringify([[300, { name: 'Harbour Tickets', scope: 'fromMonth' }]]),
    JSON.stringify(writes.update));
  check('the store re-reads the month after a split', writes.getMonth > reads, String(writes.getMonth - reads));
  check('the line shows its new category', line(300) && line(300).category_id === 107 && line(300).name === 'Harbour Tickets',
    JSON.stringify(line(300)));

  // Every month: the old behaviour, said out loud.
  writes.update.length = 0;
  await rename('Rent', 'Housing');
  await click(button('Every month'), 'Every month');
  check('Every month sends scope all', JSON.stringify(writes.update) === JSON.stringify([[302, { name: 'Housing', scope: 'all' }]]),
    JSON.stringify(writes.update));
  check('and keeps the category', line(302) && line(302).category_id === 9, JSON.stringify(line(302)));

  // No earlier month: renamed straight away, no question.
  writes.update.length = 0;
  await rename('Hotel', 'Hostel');
  check('a line without history is renamed without asking', !dialog() && JSON.stringify(writes.update) === JSON.stringify([[301, { name: 'Hostel' }]]),
    JSON.stringify(writes.update));

  // Moving a line with history asks the same way.
  const moveBtn = (name) => host().querySelector('button[aria-label="Move ' + name + ' to another group"]');
  await click(moveBtn('Housing'), 'Move Housing');
  await click(button('Fun'), 'Fun');
  const m = dialog();
  check('moving a line with history asks', m && m.textContent.includes('Move to Fun in every month?'), m ? m.textContent : 'no dialog');
  check('nothing is moved while it asks', writes.move.length === 0, JSON.stringify(writes.move));
  await click(button('Cancel'), 'Cancel');
  check('Cancel moves nothing', !dialog() && writes.move.length === 0, JSON.stringify(writes.move));
  await click(moveBtn('Housing'), 'Move Housing');
  await click(button('Fun'), 'Fun');
  await click(button('From this month on'), 'From this month on');
  check('From this month on moves with the scope', JSON.stringify(writes.move) === JSON.stringify([[302, 20, null, 'fromMonth']]),
    JSON.stringify(writes.move));
  check('the moved line shows in its new group', store.state.months['2026-11'].groups[1].items.some((i) => i.id === 302),
    JSON.stringify(store.state.months['2026-11'].groups[1]));

  // A line without history moves straight away.
  writes.move.length = 0;
  await click(moveBtn('Hostel'), 'Move Hostel');
  await click(button('Fun'), 'Fun');
  check('a line without history moves without asking', !dialog() && writes.move.length === 1 && writes.move[0][3] === undefined,
    JSON.stringify(writes.move));
  root.unmount();
}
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
    assert(failed.length === 0, `${failed.length}/${results.length} store assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`STORE_MONTHS_OK ${results.length} assertions`);
  } catch (err) {
    console.error('STORE_MONTHS_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
